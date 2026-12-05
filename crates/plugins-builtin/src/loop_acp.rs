//! ACP v2 Coding Agent 插件 (`builtin.loop.acp`)。
//! 封装 `vibeone-agent-client`，内置按会话复用的长驻进程池，
//! 完整支持工具增量状态合并、真实耗时统计、多段思考/消息换行、流式工具输出与可靠完成检测。

use crate::{BoxFuture, BuiltinPlugin, LoopRunResult, PluginContext};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::Instant,
};
use tokio::sync::{Mutex as AsyncMutex, Notify};
use vibeone_agent_client::{AgentInteractions, AgentSession, event_sink, probe};
use vibeone_protocol::{
    ApprovalDecision, InputFieldSpec, PlanItem, PluginCapability, PluginKind, PluginManifest,
    RiskLevel, StepStatus, ToolCategory, TrajectoryStep, UsageStats,
};

pub struct AcpLoopPlugin;

/// 单个 ACP 工具调用或终端命令的增量聚合状态。
#[derive(Clone)]
struct AcpToolState {
    title: String,
    tool_name: String,
    category: ToolCategory,
    input: Value,
    output: String,
    /// 累积解码后的原始终端字节流，避免多字节 UTF-8 跨分片截断导致乱码或漏解
    raw_output_bytes: Vec<u8>,
    exit_code: Option<i32>,
    started_at: Instant,
    duration_ms: u64,
    status: StepStatus,
}

/// 正在运行的单轮 ACP 回调上下文（挂载在长驻会话槽上，支持多轮无缝切换）。
struct ActiveTurnRouter {
    ctx: Arc<PluginContext>,
    reply_buf: Mutex<String>,
    /// 当前活跃的助手消息段 `(step_id, raw_msg_id, content)`，用于在时间线中按真实顺序交错渲染
    active_msg: Mutex<Option<(String, String, String)>>,
    msg_seq: AtomicU32,
    thought_buf: Mutex<String>,
    thought_seq: AtomicU32,
    thought_started: Mutex<Instant>,
    tools: Mutex<HashMap<String, AcpToolState>>,
    observed_active: AtomicBool,
    done_notify: Arc<Notify>,
    error_slot: Mutex<Option<String>>,
}

struct PooledAcpSession {
    key: String,
    session: AgentSession,
    interactions: Arc<AgentInteractions>,
    active_turn: Arc<Mutex<Option<Arc<ActiveTurnRouter>>>>,
    connected: Arc<AtomicBool>,
    turn_lock: Arc<AsyncMutex<()>>,
    /// 已同步到上游 ACP 会话的模型 ID，避免每轮重复调用 set_config_option
    applied_model: Mutex<Option<String>>,
}

static SESSION_POOL: OnceLock<AsyncMutex<HashMap<String, Arc<PooledAcpSession>>>> = OnceLock::new();

fn session_pool() -> &'static AsyncMutex<HashMap<String, Arc<PooledAcpSession>>> {
    SESSION_POOL.get_or_init(|| AsyncMutex::new(HashMap::new()))
}

impl BuiltinPlugin for AcpLoopPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "builtin.loop.acp".into(),
            name: "ACP 外部 Coding Agent".into(),
            version: "0.2.0".into(),
            description: "通过 ACP v2 协议接入 Claude Code ACP、Codex ACP 等外部 Coding Agent，复用长驻会话并将流式思考、工具与正文实时映射到执行轨迹。".into(),
            kind: PluginKind::Builtin,
            capabilities: vec![PluginCapability::AgentLoop, PluginCapability::AgentAcp],
            enabled: true,
            entry: None,
            app_entry: None,
            permissions: vec!["agent.spawn".into()],
            panels: Vec::new(),
            config_schema: Some(json!({
                "type": "object",
                "properties": {
                    "acpCommand": { "type": "string", "title": "ACP 可执行命令" },
                    "acpArgs": { "type": "array", "items": { "type": "string" }, "title": "命令行参数" }
                }
            })),
            agent_adapter: None,
        }
    }

    fn invoke<'a>(
        &'a self,
        operation: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>> {
        Box::pin(async move {
            let fallback_cmd = ctx
                .profile
                .as_ref()
                .map(|p| p.acp_command.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&ctx.config.acp_command)
                .to_string();
            let fallback_args = ctx
                .profile
                .as_ref()
                .map(|p| &p.acp_args)
                .filter(|a| !a.is_empty())
                .unwrap_or(&ctx.config.acp_args)
                .clone();

            match operation {
                "probe" => {
                    let command = input["command"]
                        .as_str()
                        .unwrap_or(&fallback_cmd)
                        .trim();
                    if command.is_empty() {
                        return Err("未指定 ACP 命令，请先在配置档案填写 acpCommand".into());
                    }
                    let args: Vec<String> = input["args"]
                        .as_array()
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|v| v.as_str().map(str::to_owned))
                                .collect()
                        })
                        .unwrap_or_else(|| fallback_args.clone());
                    let (resolved_cmd, resolved_args) =
                        resolve_acp_command(command, &args, &ctx.workspace_path)?;
                    probe(resolved_cmd, resolved_args)
                        .await
                        .map_err(|code| {
                            format!("ACP 探测失败（错误码 {code}），请确认已登录并安装对应 CLI")
                        })
                }
                "run" => run_acp_turn(input, ctx, &fallback_cmd, &fallback_args).await,
                other => Err(format!("ACP 插件不支持操作: {other}")),
            }
        })
    }
}

/// 判断解码后的终端字节是否为可安全展示的文本（避免误将普通英文单词当 Base64 解码）。
fn is_plausible_terminal_text(raw: &str, decoded: &str) -> bool {
    if decoded.is_empty() {
        return false;
    }
    let has_invalid_ctrl = decoded.chars().any(|c| {
        let code = c as u32;
        code < 0x20 && !matches!(c, '\n' | '\r' | '\t' | '\x1b' | '\x07' | '\x08')
    });
    if has_invalid_ctrl {
        return false;
    }
    // 若原始字符串含 Base64 填充或特殊字符，或解码后出现空白/换行/路径/标点/非 ASCII 字符，则确认为 Base64
    let raw_has_b64_markers = raw.contains('=') || raw.contains('+') || raw.contains('/');
    let decoded_has_rich_chars = decoded
        .chars()
        .any(|c| !c.is_ascii_alphanumeric());
    raw_has_b64_markers || decoded_has_rich_chars
}

/// 将 ACP v2 终端输出的 Base64 分片安全解码为原始字节（保留跨 chunk 的多字节 UTF-8 完整性）。
fn decode_terminal_bytes(raw: &str) -> Vec<u8> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let looks_b64 = trimmed.len() >= 4
        && trimmed.len() % 4 == 0
        && !trimmed.chars().any(char::is_whitespace)
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='));
    if looks_b64
        && let Ok(bytes) = BASE64.decode(trimmed)
        && !bytes.is_empty()
    {
        if let Ok(text) = std::str::from_utf8(&bytes) {
            if is_plausible_terminal_text(trimmed, text) {
                return bytes;
            }
        } else {
            // 若单个分片恰好切在 UTF-8 多字节字符中间，只要具备 Base64 特征标记或不含非法控制字节即采信解码字节
            let raw_has_b64_markers =
                trimmed.contains('=') || trimmed.contains('+') || trimmed.contains('/');
            let has_null_byte = bytes.contains(&0);
            if raw_has_b64_markers && !has_null_byte {
                return bytes;
            }
        }
    }
    raw.as_bytes().to_vec()
}

/// 将累积的终端原始字节转换为干净明文（UTF-8 解码 + 剥离 ANSI 控制序列 + 统一换行符）。
fn render_terminal_bytes(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    let text = String::from_utf8_lossy(bytes);
    strip_ansi_escapes(&text)
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

/// 解码 ACP v2 终端输出的 Base64 字节流，并清理 ANSI 控制序列与 CRLF 换行。
#[cfg(test)]
fn decode_terminal_output(raw: &str) -> String {
    let bytes = decode_terminal_bytes(raw);
    render_terminal_bytes(&bytes)
}

fn is_view_image_tool(raw_name: Option<&str>, title: &str) -> bool {
    if let Some(n) = raw_name
        && n.eq_ignore_ascii_case("view_image")
    {
        return true;
    }
    let lower = title.trim().to_ascii_lowercase();
    lower.starts_with("view image ") || lower == "view image" || lower == "view_image"
}

fn extract_view_image_path(title: &str) -> Option<String> {
    let trimmed = title.trim();
    if trimmed.len() > 11 && trimmed[..11].eq_ignore_ascii_case("view image ") {
        let rest = trimmed[11..].trim();
        if !rest.is_empty() {
            return Some(rest.to_string());
        }
    }
    None
}

/// 剥离终端输出中的 ANSI CSI/OSC 转义控制序列，保证阅读清晰无乱码。
fn strip_ansi_escapes(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek() {
                Some('[') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                _ => {}
            }
        } else {
            out.push(ch);
        }
    }
    out
}

/// 兼容 ACP v2 全部 ContentBlock 类型（text / resource_link / image / resource / diff / skill）
fn extract_acp_text(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return s.to_string();
    }
    match value["type"].as_str() {
        Some("text") => {
            if let Some(s) = value["text"].as_str() {
                return s.to_string();
            }
        }
        Some("resource_link") => {
            let uri = value["uri"].as_str().unwrap_or("");
            let name = value["name"]
                .as_str()
                .or_else(|| value["title"].as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| uri.rsplit('/').next().unwrap_or(uri));
            if !uri.is_empty() {
                return format!("[{name}]({uri})");
            }
            return name.to_string();
        }
        Some("image") => {
            if let Some(data) = value["data"].as_str()
                && !data.is_empty()
            {
                let mime = value["mimeType"].as_str().unwrap_or("image/png");
                return format!("\n\n![预览图](data:{mime};base64,{data})\n\n");
            }
            if let Some(uri) = value["uri"].as_str()
                && !uri.is_empty()
            {
                return format!("\n\n![预览图]({uri})\n\n");
            }
        }
        Some("resource") => {
            let res = &value["resource"];
            if let Some(text) = res["text"].as_str() {
                let uri = res["uri"].as_str().unwrap_or("");
                if !uri.is_empty() {
                    return format!("\n```\n// {uri}\n{text}\n```\n");
                }
                return text.to_string();
            }
        }
        Some("diff") => {
            let p = value["path"].as_str().unwrap_or("");
            let new_text = value["newText"].as_str().unwrap_or("");
            if !new_text.is_empty() {
                return format!("[编辑 {p}]\n{new_text}");
            }
        }
        Some("skill") => {
            if let Some(name) = value["name"].as_str() {
                return format!("`/{name}`");
            }
        }
        _ => {}
    }

    if let Some(s) = value["text"].as_str() {
        return s.to_string();
    }
    if let Some(s) = value["content"]["text"].as_str() {
        return s.to_string();
    }
    if let Some(inner) = value.get("content")
        && !inner.is_null()
    {
        let nested = extract_acp_text(inner);
        if !nested.is_empty() {
            return nested;
        }
    }
    if let Some(arr) = value.as_array() {
        return arr
            .iter()
            .map(extract_acp_text)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn extract_first_location(update: &Value) -> Option<String> {
    update["locations"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|item| item["path"].as_str().or_else(|| item["uri"].as_str()))
        .map(str::to_owned)
}

fn infer_tool_summary(kind_str: &str, raw_title: Option<&str>, input: &Value, location: Option<&str>) -> String {
    if let Some(t) = raw_title.map(str::trim).filter(|s| !s.is_empty()) {
        return t.to_string();
    }
    if let Some(cmd) = input["command"].as_str().or_else(|| input["cmd"].as_str()) {
        return cmd.to_string();
    }
    if let Some(path) = input["path"]
        .as_str()
        .or_else(|| input["file_path"].as_str())
        .or(location)
    {
        return match kind_str {
            "read" => format!("读取 {path}"),
            "edit" | "delete" | "move" => format!("编辑 {path}"),
            _ => path.to_string(),
        };
    }
    match kind_str {
        "read" => "读取文件".into(),
        "search" => "搜索代码".into(),
        "execute" => "执行命令".into(),
        "edit" => "编辑文件".into(),
        "fetch" => "网络请求".into(),
        "think" => "深度推理".into(),
        _ => "执行工具".into(),
    }
}

fn classify_acp_tool(kind_str: &str, title: &str) -> ToolCategory {
    match kind_str {
        "read" => ToolCategory::Read,
        "search" => ToolCategory::Search,
        "execute" => ToolCategory::Command,
        "edit" | "delete" | "move" => ToolCategory::Edit,
        _ => {
            let lower = title.to_lowercase();
            if lower.contains("read") || lower.contains("查看") || lower.starts_with("读取") {
                ToolCategory::Read
            } else if lower.contains("bash")
                || lower.contains("shell")
                || lower.contains("command")
                || lower.contains("exec")
                || lower.starts_with("run ")
                || lower.starts_with("执行")
            {
                ToolCategory::Command
            } else if lower.contains("edit") || lower.contains("write") || lower.starts_with("编辑") {
                ToolCategory::Edit
            } else if lower.contains("search") || lower.contains("grep") || lower.contains("find") {
                ToolCategory::Search
            } else {
                ToolCategory::Generic
            }
        }
    }
}

fn friendly_tool_label(category: ToolCategory, kind_str: &str) -> String {
    match category {
        ToolCategory::Read => "read".into(),
        ToolCategory::Search => "search".into(),
        ToolCategory::Command => "shell".into(),
        ToolCategory::Edit => "edit".into(),
        ToolCategory::Mcp => "mcp".into(),
        ToolCategory::Generic => {
            if !kind_str.is_empty() {
                kind_str.to_string()
            } else {
                "tool".into()
            }
        }
    }
}

fn schema_to_fields(raw_schema: &Value) -> Vec<InputFieldSpec> {
    let mut fields = Vec::new();
    let required_set: Vec<String> = raw_schema["required"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();

    if let Some(props) = raw_schema["properties"].as_object() {
        for (key, prop) in props {
            let options: Vec<String> = prop["enum"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_owned))
                        .collect()
                })
                .unwrap_or_default();
            let field_type = if !options.is_empty() {
                "select"
            } else if prop["type"] == "boolean" {
                "boolean"
            } else {
                "text"
            };
            fields.push(InputFieldSpec {
                name: key.clone(),
                title: prop["title"].as_str().unwrap_or(key).to_string(),
                description: prop["description"].as_str().unwrap_or("").to_string(),
                field_type: field_type.into(),
                required: required_set.contains(key),
                options,
                multiple: false,
                secret: prop["format"] == "password",
            });
        }
    }
    fields
}

/// 从思考文本中提取首个精炼标题（例如 Codex 输出的 `**Creating a fresh design file**`）。
fn extract_thought_heading(content: &str) -> String {
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let stripped = trimmed
            .trim_start_matches('#')
            .trim()
            .trim_matches('*')
            .trim();
        if !stripped.is_empty() {
            let short: String = stripped.chars().take(48).collect();
            return if stripped.chars().count() > 48 {
                format!("{short}…")
            } else {
                short
            };
        }
    }
    "思考过程".into()
}

/// 为 ACP diff 内容块构造简易 Unified Patch 供前端 `@pierre/diffs` 渲染。
fn build_simple_patch(path: &str, old_text: &str, new_text: &str) -> (String, u32, u32) {
    let old_lines: Vec<&str> = if old_text.is_empty() {
        Vec::new()
    } else {
        old_text.lines().collect()
    };
    let new_lines: Vec<&str> = if new_text.is_empty() {
        Vec::new()
    } else {
        new_text.lines().collect()
    };
    if old_lines.is_empty() && new_lines.is_empty() {
        return (String::new(), 0, 0);
    }
    let mut out = format!(
        "--- a/{path}\n+++ b/{path}\n@@ -1,{} +1,{} @@\n",
        old_lines.len(),
        new_lines.len()
    );
    for l in &old_lines {
        out.push('-');
        out.push_str(l);
        out.push('\n');
    }
    for l in &new_lines {
        out.push('+');
        out.push_str(l);
        out.push('\n');
    }
    (out, new_lines.len() as u32, old_lines.len() as u32)
}

/// 结束当前正在进行的思考段并开启下一次独立思考段（保证思考与工具穿插时时间线顺序完全正确）
async fn finish_active_thought_segment(router: &ActiveTurnRouter) {
    let content = {
        let mut guard = router.thought_buf.lock().expect("thought poisoned");
        let cleaned = guard.trim_start_matches(['\n', '\r']).to_string();
        guard.clear();
        if cleaned.is_empty() {
            return;
        }
        cleaned
    };
    let seq = router.thought_seq.fetch_add(1, Ordering::SeqCst);
    let dur = {
        let mut ts = router.thought_started.lock().expect("ts poisoned");
        let elapsed = ts.elapsed().as_millis() as u64;
        *ts = Instant::now();
        elapsed
    };
    router
        .ctx
        .emit_step(TrajectoryStep::Reasoning {
            id: format!("acp-thought-{seq}"),
            title: extract_thought_heading(&content),
            content,
            duration_ms: dur,
            finished: true,
        })
        .await;
}

/// 结束当前正在进行的助手消息段并持久化，确保交错时间线顺序与持久化完全一致。
async fn finish_active_message_segment(router: &ActiveTurnRouter) {
    let finished_seg = {
        let mut guard = router.active_msg.lock().expect("active_msg poisoned");
        guard.take()
    };
    if let Some((step_id, _raw_id, content)) = finished_seg
        && !content.is_empty()
    {
        router
            .ctx
            .emit_step(TrajectoryStep::AssistantMessage {
                id: step_id,
                content,
                finished: true,
            })
            .await;
    }
}

async fn get_or_connect_session(
    session_id: &str,
    command: &str,
    args: &[String],
    workspace: &Path,
    ctx: &Arc<PluginContext>,
) -> Result<Arc<PooledAcpSession>, String> {
    let _ = ctx;
    let pool_key = format!(
        "{}|{}|{}|{}",
        session_id,
        command,
        args.join(" "),
        workspace.display()
    );

    {
        let pool = session_pool().lock().await;
        if let Some(existing) = pool.get(session_id)
            && existing.key == pool_key
            && existing.connected.load(Ordering::SeqCst)
        {
            return Ok(Arc::clone(existing));
        }
    }

    let (resolved_cmd, resolved_args) = resolve_acp_command(command, args, workspace)?;
    let interactions = Arc::new(AgentInteractions::default());
    let interactions_for_sink = Arc::clone(&interactions);
    let active_turn: Arc<Mutex<Option<Arc<ActiveTurnRouter>>>> = Arc::new(Mutex::new(None));
    let active_turn_for_sink = Arc::clone(&active_turn);
    let connected = Arc::new(AtomicBool::new(true));
    let connected_for_sink = Arc::clone(&connected);

    let sink = event_sink(move |event| {
        let active_slot = Arc::clone(&active_turn_for_sink);
        let interactions = Arc::clone(&interactions_for_sink);
        let connected = Arc::clone(&connected_for_sink);

        async move {
            let current = active_slot.lock().expect("active_turn poisoned").clone();
            match event["type"].as_str() {
                Some("update") => {
                    let Some(router) = current else {
                        return Ok(());
                    };
                    let update = &event["notification"]["update"];
                    match update["sessionUpdate"].as_str() {
                        Some("agent_thought_chunk" | "agent_thought") => {
                            let text = extract_acp_text(&update["content"]);
                            if !text.is_empty() {
                                finish_active_message_segment(&router).await;
                                router.observed_active.store(true, Ordering::SeqCst);
                                let (accumulated, seq, dur) = {
                                    let mut guard =
                                        router.thought_buf.lock().expect("thought poisoned");
                                    if guard.is_empty() {
                                        *router.thought_started.lock().expect("ts poisoned") =
                                            Instant::now();
                                    }
                                    if update["sessionUpdate"] == "agent_thought_chunk" {
                                        guard.push_str(&text);
                                    } else {
                                        *guard = text;
                                    }
                                    let dur = router
                                        .thought_started
                                        .lock()
                                        .expect("ts poisoned")
                                        .elapsed()
                                        .as_millis()
                                        as u64;
                                    let cleaned = guard.trim_start_matches(['\n', '\r']).to_string();
                                    (
                                        cleaned,
                                        router.thought_seq.load(Ordering::SeqCst),
                                        dur,
                                    )
                                };
                                if !accumulated.is_empty() {
                                    router
                                        .ctx
                                        .emit_step(TrajectoryStep::Reasoning {
                                            id: format!("acp-thought-{seq}"),
                                            title: extract_thought_heading(&accumulated),
                                            content: accumulated,
                                            duration_ms: dur,
                                            finished: false,
                                        })
                                        .await;
                                }
                            }
                        }
                        Some("agent_message_chunk") => {
                            let text = extract_acp_text(&update["content"]);
                            if !text.is_empty() {
                                finish_active_thought_segment(&router).await;
                                router.observed_active.store(true, Ordering::SeqCst);
                                let incoming_id = update["messageId"]
                                    .as_str()
                                    .unwrap_or("")
                                    .to_string();

                                let (closed_prev, cur_step_id, cur_content, delta_for_reply) = {
                                    let mut active =
                                        router.active_msg.lock().expect("active_msg poisoned");
                                    let mut reply =
                                        router.reply_buf.lock().expect("reply poisoned");

                                    let mut closed: Option<(String, String)> = None;
                                    let switched = match active.as_ref() {
                                        Some((_, prev_raw, _)) => {
                                            !incoming_id.is_empty()
                                                && !prev_raw.is_empty()
                                                && *prev_raw != incoming_id
                                        }
                                        None => false,
                                    };
                                    if switched && let Some((pid, _, pcontent)) = active.take() {
                                        closed = Some((pid, pcontent));
                                    }

                                    let is_new_seg = active.is_none();
                                    let (step_id, content) = match active.as_mut() {
                                        Some((sid, raw_id, buf)) => {
                                            if raw_id.is_empty() && !incoming_id.is_empty() {
                                                *raw_id = incoming_id;
                                            }
                                            buf.push_str(&text);
                                            (sid.clone(), buf.clone())
                                        }
                                        None => {
                                            let seq =
                                                router.msg_seq.fetch_add(1, Ordering::SeqCst);
                                            let sid = format!("acp-msg-{seq}");
                                            *active =
                                                Some((sid.clone(), incoming_id, text.clone()));
                                            (sid, text.clone())
                                        }
                                    };

                                    let mut delta = String::new();
                                    if is_new_seg && !reply.is_empty() && !reply.ends_with('\n') {
                                        delta.push_str("\n\n");
                                    }
                                    delta.push_str(&text);
                                    reply.push_str(&delta);
                                    (closed, step_id, content, delta)
                                };

                                if let Some((prev_id, prev_content)) = closed_prev
                                    && !prev_content.is_empty()
                                {
                                    router
                                        .ctx
                                        .emit_step(TrajectoryStep::AssistantMessage {
                                            id: prev_id,
                                            content: prev_content,
                                            finished: true,
                                        })
                                        .await;
                                }

                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::AssistantMessage {
                                        id: cur_step_id,
                                        content: cur_content,
                                        finished: false,
                                    })
                                    .await;
                                router.ctx.emit_assistant_delta(delta_for_reply).await;
                            }
                        }
                        Some("agent_message") => {
                            let full_text = extract_acp_text(&update["content"]);
                            if !full_text.is_empty() {
                                finish_active_thought_segment(&router).await;
                                router.observed_active.store(true, Ordering::SeqCst);
                                let incoming_id = update["messageId"]
                                    .as_str()
                                    .unwrap_or("")
                                    .to_string();

                                let (closed_prev, step_id, final_seg_content, delta_to_emit) = {
                                    let mut active =
                                        router.active_msg.lock().expect("active_msg poisoned");
                                    let mut reply =
                                        router.reply_buf.lock().expect("reply poisoned");

                                    let mut closed: Option<(String, String)> = None;
                                    let same_seg = match active.as_ref() {
                                        Some((_, prev_raw, prev_buf)) => {
                                            (!incoming_id.is_empty() && *prev_raw == incoming_id)
                                                || full_text.starts_with(prev_buf.as_str())
                                        }
                                        None => false,
                                    };

                                    if same_seg {
                                        let (sid, _, prev_buf) =
                                            active.take().expect("checked above");
                                        let delta = if let Some(rest) =
                                            full_text.strip_prefix(prev_buf.as_str())
                                        {
                                            reply.push_str(rest);
                                            rest.to_string()
                                        } else {
                                            String::new()
                                        };
                                        (closed, sid, full_text.clone(), delta)
                                    } else {
                                        if let Some((pid, _, pcontent)) = active.take() {
                                            closed = Some((pid, pcontent));
                                        }
                                        let seq = router.msg_seq.fetch_add(1, Ordering::SeqCst);
                                        let sid = format!("acp-msg-{seq}");
                                        let delta = if reply.ends_with(&full_text) {
                                            String::new()
                                        } else {
                                            let prefix = if !reply.is_empty()
                                                && !reply.ends_with('\n')
                                            {
                                                "\n\n"
                                            } else {
                                                ""
                                            };
                                            let out = format!("{prefix}{full_text}");
                                            reply.push_str(&out);
                                            out
                                        };
                                        (closed, sid, full_text.clone(), delta)
                                    }
                                };

                                if let Some((prev_id, prev_content)) = closed_prev
                                    && !prev_content.is_empty()
                                {
                                    router
                                        .ctx
                                        .emit_step(TrajectoryStep::AssistantMessage {
                                            id: prev_id,
                                            content: prev_content,
                                            finished: true,
                                        })
                                        .await;
                                }

                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::AssistantMessage {
                                        id: step_id,
                                        content: final_seg_content,
                                        finished: true,
                                    })
                                    .await;
                                if !delta_to_emit.is_empty() {
                                    router.ctx.emit_assistant_delta(delta_to_emit).await;
                                }
                            }
                        }
                        Some("tool_call" | "tool_call_update") => {
                            finish_active_thought_segment(&router).await;
                            finish_active_message_segment(&router).await;
                            router.observed_active.store(true, Ordering::SeqCst);

                            let call_id = update["toolCallId"]
                                .as_str()
                                .unwrap_or("acp-tool")
                                .to_string();
                            let raw_title = update["title"].as_str();
                            let raw_name = update["name"].as_str();
                            let kind_str = update["kind"].as_str().unwrap_or("");
                            let location = extract_first_location(update);
                            let raw_input = update.get("rawInput").cloned().unwrap_or(Value::Null);

                            let extracted_output = update
                                .get("rawOutput")
                                .and_then(|v| {
                                    if v.is_null() {
                                        None
                                    } else if let Some(s) = v.as_str() {
                                        (!s.is_empty()).then(|| s.to_string())
                                    } else {
                                        serde_json::to_string_pretty(v).ok()
                                    }
                                })
                                .or_else(|| {
                                    let t = extract_acp_text(&update["content"]);
                                    (!t.is_empty()).then_some(t)
                                });

                            let next_status = match update["status"].as_str() {
                                Some("completed") => Some(StepStatus::Completed),
                                Some("failed") => Some(StepStatus::Failed),
                                Some("pending" | "in_progress") => Some(StepStatus::Running),
                                _ => None,
                            };

                            // 增量合并工具状态：绝不用空的 tool_call_update 字段覆盖已有标题和输入！
                            let snapshot = {
                                let mut map = router.tools.lock().expect("tools poisoned");
                                let entry = map.entry(call_id.clone()).or_insert_with(|| {
                                    let init_input = if !raw_input.is_null() {
                                        raw_input.clone()
                                    } else if let Some(loc) = &location {
                                        json!({ "path": loc })
                                    } else if let Some(img_path) =
                                        raw_title.and_then(extract_view_image_path)
                                    {
                                        json!({ "path": img_path })
                                    } else {
                                        Value::Null
                                    };
                                    let title = infer_tool_summary(
                                        kind_str,
                                        raw_title,
                                        &init_input,
                                        location.as_deref(),
                                    );
                                    let cat = classify_acp_tool(kind_str, &title);
                                    let resolved_name = if is_view_image_tool(raw_name, &title) {
                                        "view_image".into()
                                    } else {
                                        friendly_tool_label(cat, kind_str)
                                    };
                                    AcpToolState {
                                        tool_name: resolved_name,
                                        title,
                                        category: cat,
                                        input: init_input,
                                        output: String::new(),
                                        raw_output_bytes: Vec::new(),
                                        exit_code: None,
                                        started_at: Instant::now(),
                                        duration_ms: 0,
                                        status: StepStatus::Running,
                                    }
                                });

                                if !raw_input.is_null() {
                                    entry.input = raw_input;
                                } else if entry.input.is_null() {
                                    if let Some(loc) = &location {
                                        entry.input = json!({ "path": loc });
                                    } else if let Some(img_path) =
                                        raw_title.and_then(extract_view_image_path)
                                    {
                                        entry.input = json!({ "path": img_path });
                                    }
                                }
                                if let Some(t) = raw_title.map(str::trim).filter(|s| !s.is_empty())
                                {
                                    entry.title = t.to_string();
                                }
                                if is_view_image_tool(raw_name, &entry.title) {
                                    entry.category = ToolCategory::Read;
                                    entry.tool_name = "view_image".into();
                                    if entry.input.is_null()
                                        && let Some(img_path) =
                                            extract_view_image_path(&entry.title)
                                    {
                                        entry.input = json!({ "path": img_path });
                                    }
                                } else if !kind_str.is_empty() {
                                    entry.category = classify_acp_tool(kind_str, &entry.title);
                                    entry.tool_name =
                                        friendly_tool_label(entry.category, kind_str);
                                }
                                if let Some(out) = extracted_output {
                                    entry.output = out;
                                }
                                if let Some(st) = next_status {
                                    entry.status = st;
                                }
                                entry.duration_ms =
                                    entry.started_at.elapsed().as_millis() as u64;
                                entry.clone()
                            };

                            router
                                .ctx
                                .emit_step(TrajectoryStep::ToolCall {
                                    id: call_id.clone(),
                                    tool_name: snapshot.tool_name,
                                    category: snapshot.category,
                                    summary: snapshot.title,
                                    input: snapshot.input,
                                    output: (!snapshot.output.is_empty())
                                        .then_some(snapshot.output),
                                    exit_code: snapshot.exit_code,
                                    duration_ms: snapshot.duration_ms,
                                    status: snapshot.status,
                                })
                                .await;

                            // 若工具 content 中包含结构化文件 Diff，则同步发射 FileDiff 语法高亮卡片
                            if let Some(arr) = update["content"].as_array() {
                                for (idx, item) in arr.iter().enumerate() {
                                    if item["type"].as_str() == Some("diff")
                                        && let Some(diff_path) = item["path"].as_str()
                                    {
                                        let old_t = item["oldText"].as_str().unwrap_or("");
                                        let new_t = item["newText"].as_str().unwrap_or("");
                                        let (patch, adds, dels) =
                                            build_simple_patch(diff_path, old_t, new_t);
                                        if !patch.is_empty() {
                                            router
                                                .ctx
                                                .emit_step(TrajectoryStep::FileDiff {
                                                    id: format!("acp-diff-{call_id}-{idx}"),
                                                    path: diff_path.to_string(),
                                                    additions: adds,
                                                    deletions: dels,
                                                    diff: patch,
                                                    status: StepStatus::Completed,
                                                })
                                                .await;
                                        }
                                    }
                                }
                            }
                        }
                        Some("terminal_update") => {
                            // Codex ACP v2 原生终端命令事件：携带 command、cwd、exitStatus、output.data（Base64 编码）
                            finish_active_thought_segment(&router).await;
                            finish_active_message_segment(&router).await;
                            router.observed_active.store(true, Ordering::SeqCst);
                            let term_id = update["terminalId"]
                                .as_str()
                                .unwrap_or("acp-term")
                                .to_string();
                            let cmd_text = update["command"].as_str().map(str::trim).filter(|s| !s.is_empty());
                            let output_bytes = update["output"]["data"]
                                .as_str()
                                .map(decode_terminal_bytes);
                            let exit_code = update["exitStatus"]["exitCode"]
                                .as_i64()
                                .map(|v| v as i32);

                            let snapshot = {
                                let mut map = router.tools.lock().expect("tools poisoned");
                                let entry = map.entry(term_id.clone()).or_insert_with(|| {
                                    let title = cmd_text.unwrap_or("终端命令").to_string();
                                    AcpToolState {
                                        title: title.clone(),
                                        tool_name: "shell".into(),
                                        category: ToolCategory::Command,
                                        input: json!({ "command": title }),
                                        output: String::new(),
                                        raw_output_bytes: Vec::new(),
                                        exit_code: None,
                                        started_at: Instant::now(),
                                        duration_ms: 0,
                                        status: StepStatus::Running,
                                    }
                                });
                                entry.category = ToolCategory::Command;
                                entry.tool_name = "shell".into();
                                if let Some(cmd) = cmd_text {
                                    entry.title = cmd.to_string();
                                    entry.input = json!({ "command": cmd });
                                }
                                if let Some(bytes) = output_bytes
                                    && !bytes.is_empty()
                                {
                                    entry.raw_output_bytes = bytes;
                                    entry.output = render_terminal_bytes(&entry.raw_output_bytes);
                                }
                                if let Some(code) = exit_code {
                                    entry.exit_code = Some(code);
                                    entry.status = if code == 0 {
                                        StepStatus::Completed
                                    } else {
                                        StepStatus::Failed
                                    };
                                }
                                entry.duration_ms = entry.started_at.elapsed().as_millis() as u64;
                                entry.clone()
                            };

                            router
                                .ctx
                                .emit_step(TrajectoryStep::ToolCall {
                                    id: term_id,
                                    tool_name: snapshot.tool_name,
                                    category: snapshot.category,
                                    summary: snapshot.title,
                                    input: snapshot.input,
                                    output: (!snapshot.output.is_empty())
                                        .then_some(snapshot.output),
                                    exit_code: snapshot.exit_code,
                                    duration_ms: snapshot.duration_ms,
                                    status: snapshot.status,
                                })
                                .await;
                        }
                        Some("terminal_output_chunk") => {
                            finish_active_thought_segment(&router).await;
                            finish_active_message_segment(&router).await;
                            router.observed_active.store(true, Ordering::SeqCst);
                            let term_id = update["terminalId"]
                                .as_str()
                                .unwrap_or("acp-term")
                                .to_string();
                            let chunk_bytes = update["data"]
                                .as_str()
                                .map(decode_terminal_bytes)
                                .unwrap_or_default();
                            if !chunk_bytes.is_empty() {
                                let snapshot = {
                                    let mut map = router.tools.lock().expect("tools poisoned");
                                    let entry = map.entry(term_id.clone()).or_insert_with(|| {
                                        AcpToolState {
                                            title: "终端命令".into(),
                                            tool_name: "shell".into(),
                                            category: ToolCategory::Command,
                                            input: Value::Null,
                                            output: String::new(),
                                            raw_output_bytes: Vec::new(),
                                            exit_code: None,
                                            started_at: Instant::now(),
                                            duration_ms: 0,
                                            status: StepStatus::Running,
                                        }
                                    });
                                    entry.raw_output_bytes.extend_from_slice(&chunk_bytes);
                                    entry.output = render_terminal_bytes(&entry.raw_output_bytes);
                                    entry.duration_ms =
                                        entry.started_at.elapsed().as_millis() as u64;
                                    entry.clone()
                                };
                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::ToolCall {
                                        id: term_id,
                                        tool_name: snapshot.tool_name,
                                        category: snapshot.category,
                                        summary: snapshot.title,
                                        input: snapshot.input,
                                        output: (!snapshot.output.is_empty())
                                            .then_some(snapshot.output),
                                        exit_code: snapshot.exit_code,
                                        duration_ms: snapshot.duration_ms,
                                        status: snapshot.status,
                                    })
                                    .await;
                            }
                        }
                        Some("tool_call_content_chunk") => {
                            router.observed_active.store(true, Ordering::SeqCst);
                            let call_id = update["toolCallId"]
                                .as_str()
                                .unwrap_or("acp-tool")
                                .to_string();
                            let chunk_text = extract_acp_text(&update["content"]);
                            if !chunk_text.is_empty() {
                                let snapshot = {
                                    let mut map = router.tools.lock().expect("tools poisoned");
                                    let entry = map.entry(call_id.clone()).or_insert_with(|| {
                                        AcpToolState {
                                            title: "执行工具".into(),
                                            tool_name: "tool".into(),
                                            category: ToolCategory::Generic,
                                            input: Value::Null,
                                            output: String::new(),
                                            raw_output_bytes: Vec::new(),
                                            exit_code: None,
                                            started_at: Instant::now(),
                                            duration_ms: 0,
                                            status: StepStatus::Running,
                                        }
                                    });
                                    entry.output.push_str(&chunk_text);
                                    entry.duration_ms =
                                        entry.started_at.elapsed().as_millis() as u64;
                                    entry.clone()
                                };
                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::ToolCall {
                                        id: call_id,
                                        tool_name: snapshot.tool_name,
                                        category: snapshot.category,
                                        summary: snapshot.title,
                                        input: snapshot.input,
                                        output: Some(snapshot.output),
                                        exit_code: None,
                                        duration_ms: snapshot.duration_ms,
                                        status: snapshot.status,
                                    })
                                    .await;
                            }
                        }
                        Some("plan" | "plan_update") => {
                            finish_active_thought_segment(&router).await;
                            finish_active_message_segment(&router).await;
                            router.observed_active.store(true, Ordering::SeqCst);

                            let plan_id = update["plan"]["planId"]
                                .as_str()
                                .or_else(|| update["planId"].as_str())
                                .unwrap_or("default")
                                .to_string();

                            let entries = update["entries"]
                                .as_array()
                                .or_else(|| update["plan"]["entries"].as_array());
                            let items: Vec<PlanItem> = entries
                                .map(|arr| {
                                    arr.iter()
                                        .filter_map(|e| {
                                            let content = e["content"]
                                                .as_str()
                                                .or_else(|| e["step"].as_str())?
                                                .trim();
                                            if content.is_empty() {
                                                return None;
                                            }
                                            let status = match e["status"].as_str() {
                                                Some("completed" | "done") => "completed",
                                                Some("in_progress" | "running") => "in_progress",
                                                _ => "pending",
                                            }
                                            .to_string();
                                            let priority =
                                                e["priority"].as_str().map(str::to_owned);
                                            Some(PlanItem {
                                                content: content.to_string(),
                                                status,
                                                priority,
                                            })
                                        })
                                        .collect()
                                })
                                .unwrap_or_default();

                            let markdown = if update["plan"]["type"].as_str() == Some("markdown") {
                                update["plan"]["content"]
                                    .as_str()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .map(str::to_owned)
                            } else {
                                None
                            };

                            if !items.is_empty() || markdown.is_some() {
                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::Plan {
                                        id: format!("acp-plan-{plan_id}"),
                                        plan_id,
                                        items,
                                        markdown,
                                    })
                                    .await;
                            }
                        }
                        Some("state_update") => match update["state"].as_str() {
                            Some("idle") => {
                                let has_stop = update["stopReason"].is_string();
                                if router.observed_active.load(Ordering::SeqCst) || has_stop {
                                    if update["stopReason"] == "error" {
                                        let msg = update["error"]["message"]
                                            .as_str()
                                            .unwrap_or("ACP Agent 报告执行失败")
                                            .to_string();
                                        *router.error_slot.lock().expect("error poisoned") =
                                            Some(msg);
                                    }
                                    router.done_notify.notify_one();
                                }
                            }
                            Some(_) => {
                                router.observed_active.store(true, Ordering::SeqCst);
                            }
                            None => {}
                        },
                        _ => {}
                    }
                }
                Some("permission") => {
                    let Some(router) = current else {
                        return Ok(());
                    };
                    router.observed_active.store(true, Ordering::SeqCst);
                    let perm_id = event["id"].as_str().unwrap_or("").to_string();
                    let req = &event["request"];
                    let title = req["toolCall"]["title"]
                        .as_str()
                        .unwrap_or("ACP 权限审批")
                        .to_string();
                    let first_allow = req["options"]
                        .as_array()
                        .and_then(|opts| {
                            opts.iter()
                                .find(|o| {
                                    matches!(
                                        o["kind"].as_str(),
                                        Some("allow_once" | "allow_always")
                                    )
                                })
                                .or_else(|| opts.first())
                        })
                        .and_then(|o| o["optionId"].as_str())
                        .map(str::to_owned);
                    let deny_opt = req["options"]
                        .as_array()
                        .and_then(|opts| {
                            opts.iter().find(|o| {
                                matches!(
                                    o["kind"].as_str(),
                                    Some("reject_once" | "reject_always")
                                )
                            })
                        })
                        .and_then(|o| o["optionId"].as_str())
                        .map(str::to_owned);

                    let ctx_wait = Arc::clone(&router.ctx);
                    tokio::spawn(async move {
                        let decision = ctx_wait
                            .request_approval(
                                &title,
                                "外部 ACP Agent 请求执行敏感操作",
                                &title,
                                RiskLevel::Medium,
                            )
                            .await
                            .unwrap_or(ApprovalDecision::Deny);
                        let chosen = match decision {
                            ApprovalDecision::ApproveOnce | ApprovalDecision::ApproveAlways => {
                                first_allow
                            }
                            ApprovalDecision::Deny => deny_opt,
                        };
                        if let Some(opt_id) = chosen {
                            let _ = interactions.decide(&perm_id, &opt_id);
                        }
                    });
                }
                Some("input") => {
                    let Some(router) = current else {
                        return Ok(());
                    };
                    router.observed_active.store(true, Ordering::SeqCst);
                    let input_id = event["id"].as_str().unwrap_or("").to_string();
                    let req = &event["request"];
                    let message = req["message"]
                        .as_str()
                        .unwrap_or("ACP Agent 请求补充输入")
                        .to_string();
                    let fields = schema_to_fields(&req["requestedSchema"]);
                    let ctx_wait = Arc::clone(&router.ctx);
                    tokio::spawn(async move {
                        let answer = match ctx_wait
                            .request_input("ACP 补充输入", &message, fields)
                            .await
                        {
                            Ok(Some(content)) => json!({ "action": "accept", "content": content }),
                            _ => json!({ "action": "cancel" }),
                        };
                        let _ = interactions.answer(&input_id, answer);
                    });
                }
                Some("disconnected") => {
                    connected.store(false, Ordering::SeqCst);
                    if let Some(router) = current {
                        if let Some(err) = event["error"].as_str() {
                            *router.error_slot.lock().expect("error poisoned") =
                                Some(err.to_string());
                        }
                        router.done_notify.notify_one();
                    }
                }
                _ => {}
            }
            Ok(())
        }
    });

    let session = AgentSession::connect_with_interactions(
        resolved_cmd,
        resolved_args,
        workspace.to_path_buf(),
        sink,
        Arc::clone(&interactions),
    )
    .await
    .map_err(|e| format!("启动 ACP 进程（{command}）失败：{e}"))?;

    let pooled = Arc::new(PooledAcpSession {
        key: pool_key,
        session,
        interactions,
        active_turn,
        connected,
        turn_lock: Arc::new(AsyncMutex::new(())),
        applied_model: Mutex::new(None),
    });

    let mut pool = session_pool().lock().await;
    if let Some(old) = pool.insert(session_id.to_string(), Arc::clone(&pooled)) {
        tokio::spawn(async move {
            old.session.shutdown().await;
        });
    }
    Ok(pooled)
}

async fn run_acp_turn(
    input: Value,
    ctx: Arc<PluginContext>,
    fallback_cmd: &str,
    fallback_args: &[String],
) -> Result<Value, String> {
    let command = input["command"]
        .as_str()
        .unwrap_or(fallback_cmd)
        .trim()
        .to_string();
    if command.is_empty() {
        return Err(
            "ACP Agent 命令未配置，请在“设置 -> Agent”中填写 ACP 命令（或切换回 ReAct 内置引擎）"
                .into(),
        );
    }
    let prompt = input["prompt"]
        .as_str()
        .ok_or_else(|| "缺少 prompt 参数".to_string())?
        .to_string();
    let args: Vec<String> = input["args"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_else(|| fallback_args.to_vec());

    let started = Instant::now();
    let pooled =
        get_or_connect_session(&ctx.session_id, &command, &args, &ctx.workspace_path, &ctx).await?;
    let _turn_guard = pooled.turn_lock.lock().await;

    let router = Arc::new(ActiveTurnRouter {
        ctx: Arc::clone(&ctx),
        reply_buf: Mutex::new(String::new()),
        active_msg: Mutex::new(None),
        msg_seq: AtomicU32::new(0),
        thought_buf: Mutex::new(String::new()),
        thought_seq: AtomicU32::new(0),
        thought_started: Mutex::new(Instant::now()),
        tools: Mutex::new(HashMap::new()),
        observed_active: AtomicBool::new(false),
        done_notify: Arc::new(Notify::new()),
        error_slot: Mutex::new(None),
    });

    *pooled.active_turn.lock().expect("active_turn poisoned") = Some(Arc::clone(&router));

    // 若当前会话指定了模型，且与上次应用到 ACP 会话的模型不同，则通过 ACP v2 set_config_option 实时切换
    if let Some(desired_model) = ctx
        .profile
        .as_ref()
        .map(|p| p.model_name.trim())
        .filter(|m| !m.is_empty())
    {
        let needs_apply = {
            let guard = pooled.applied_model.lock().expect("applied_model poisoned");
            guard.as_deref() != Some(desired_model)
        };
        if needs_apply
            && pooled
                .session
                .configure("model", Value::String(desired_model.to_string()))
                .await
                .is_ok()
        {
            *pooled.applied_model.lock().expect("applied_model poisoned") =
                Some(desired_model.to_string());
        }
    }

    let prompt_result = pooled.session.prompt(&prompt).await;
    let prompt_stop_reason = match prompt_result {
        Ok(val) => val["stopReason"].as_str().map(str::to_owned),
        Err(err) => {
            *pooled.active_turn.lock().expect("active_turn poisoned") = None;
            pooled.connected.store(false, Ordering::SeqCst);
            let mut pool = session_pool().lock().await;
            pool.remove(&ctx.session_id);
            return Err(err);
        }
    };

    // 若 ACP Agent 在 prompt RPC 响应里直接返回了 stopReason，则无需死等 state_update: idle
    if prompt_stop_reason.is_none() {
        loop {
            if ctx.is_cancelled() {
                let _ = pooled.session.cancel();
                *pooled.active_turn.lock().expect("active_turn poisoned") = None;
                return Err("任务已取消".into());
            }
            if !pooled.connected.load(Ordering::SeqCst) {
                break;
            }
            tokio::select! {
                _ = router.done_notify.notified() => break,
                _ = tokio::time::sleep(std::time::Duration::from_millis(80)) => {}
            }
        }
    } else {
        // 给尾帧 notification 留 60ms 刷新窗口
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    }

    finish_active_thought_segment(&router).await;
    finish_active_message_segment(&router).await;
    *pooled.active_turn.lock().expect("active_turn poisoned") = None;
    let _ = &pooled.interactions;

    if !pooled.connected.load(Ordering::SeqCst) {
        let mut pool = session_pool().lock().await;
        pool.remove(&ctx.session_id);
    }

    if let Some(err) = router.error_slot.lock().expect("error poisoned").take() {
        return Err(err);
    }

    let assistant_message = router.reply_buf.lock().expect("reply poisoned").clone();
    let tool_calls = router.tools.lock().expect("tools poisoned").len() as u32;
    let usage = UsageStats {
        duration_ms: started.elapsed().as_millis() as u64,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls,
    };

    serde_json::to_value(LoopRunResult {
        assistant_message,
        usage,
    })
    .map_err(|e| e.to_string())
}

/// 解析外部 ACP 可执行命令路径
pub fn resolve_acp_command(
    command: &str,
    args: &[String],
    workspace: &Path,
) -> Result<(PathBuf, Vec<String>), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("ACP 命令不能为空".into());
    }

    let raw_path = PathBuf::from(trimmed);
    let candidate = if trimmed.contains(std::path::MAIN_SEPARATOR) || trimmed.contains('/') {
        let p = if raw_path.is_absolute() {
            raw_path
        } else {
            workspace.join(raw_path)
        };
        if p.is_file() { Some(p) } else { None }
    } else {
        locate_command_binary(trimmed, workspace)
    };

    let Some(resolved) = candidate else {
        return Err(format!(
            "未找到 ACP 可执行命令 `{trimmed}`。请确认：\n\
            1) 已在仓库根目录执行 `npm install`（安装 `@agentclientprotocol/codex-acp` / `@agentclientprotocol/claude-agent-acp`）；\n\
            2) 或已在“设置 -> Agent”中将该档案的 `acpCommand` 设为绝对路径；\n\
            3) 或切换至内置「ReAct 引擎」直接通过 API Key 对话。"
        ));
    };

    if is_node_script(&resolved)
        && let Some(node_bin) = find_node_binary()
    {
        let mut next_args = Vec::with_capacity(args.len() + 1);
        next_args.push(resolved.to_string_lossy().to_string());
        next_args.extend(args.iter().cloned());
        return Ok((node_bin, next_args));
    }

    Ok((resolved, args.to_vec()))
}

fn locate_command_binary(name: &str, workspace: &Path) -> Option<PathBuf> {
    let bin_names: Vec<String> = if cfg!(windows) {
        vec![format!("{name}.cmd"), format!("{name}.exe"), name.to_string()]
    } else {
        vec![name.to_string()]
    };

    let mut roots = vec![workspace.to_path_buf()];
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe()
        && let Some(parent) = exe.parent()
    {
        roots.push(parent.to_path_buf());
    }

    for root in roots {
        for ancestor in root.ancestors() {
            let nm_bin = ancestor.join("node_modules").join(".bin");
            for bn in &bin_names {
                let p = nm_bin.join(bn);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    if let Some(home) = home_dir() {
        let vibeone_bin = home.join(".vibeone").join("node_modules").join(".bin");
        for bn in &bin_names {
            let p = vibeone_bin.join(bn);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for bn in &bin_names {
                let p = dir.join(bn);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }

    for dir in extra_search_bin_dirs() {
        for bn in &bin_names {
            let p = dir.join(bn);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    None
}

fn find_node_binary() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("VIBEONE_NODE") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let node_name = if cfg!(windows) { "node.exe" } else { "node" };
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let p = dir.join(node_name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    for dir in extra_search_bin_dirs() {
        let p = dir.join(node_name);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

fn extra_search_bin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = home_dir() {
        let nvm_versions = home.join(".nvm").join("versions").join("node");
        if let Ok(rd) = std::fs::read_dir(&nvm_versions) {
            let mut entries: Vec<PathBuf> = rd
                .flatten()
                .map(|e| e.path().join("bin"))
                .filter(|p| p.is_dir())
                .collect();
            entries.sort();
            entries.reverse();
            dirs.extend(entries);
        }
        dirs.push(home.join(".node").join("node_global").join("bin"));
        dirs.push(home.join(".npm-global").join("bin"));
        dirs.push(home.join(".volta").join("bin"));
        dirs.push(home.join(".fnm").join("current").join("bin"));
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".cargo").join("bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    dirs
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

fn is_node_script(path: &Path) -> bool {
    let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if let Some(ext) = target.extension().and_then(|e| e.to_str())
        && matches!(ext, "js" | "mjs" | "cjs")
    {
        return true;
    }
    if let Ok(mut file) = std::fs::File::open(&target) {
        use std::io::Read;
        let mut head = [0_u8; 96];
        if let Ok(n) = file.read(&mut head) {
            let first_line = String::from_utf8_lossy(&head[..n]);
            if first_line.starts_with("#!") && first_line.contains("node") {
                return true;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_acp_command_returns_actionable_chinese_error() {
        let err = resolve_acp_command(
            "definitely-nonexistent-acp-binary-xyz",
            &[],
            Path::new("/tmp"),
        )
        .unwrap_err();
        assert!(err.contains("未找到 ACP 可执行命令"));
        assert!(err.contains("npm install"));
    }

    #[test]
    fn extract_acp_text_supports_object_array_resource_link_and_image() {
        assert_eq!(
            extract_acp_text(&json!({"type": "text", "text": "hello"})),
            "hello"
        );
        assert_eq!(
            extract_acp_text(&json!([
                {"type": "text", "text": "你好"},
                {"type": "text", "text": "世界"}
            ])),
            "你好世界"
        );
        assert_eq!(
            extract_acp_text(&json!({
                "type": "resource_link",
                "name": "pelican-cyclist.svg",
                "uri": "file:///tmp/pelican-cyclist.svg"
            })),
            "[pelican-cyclist.svg](file:///tmp/pelican-cyclist.svg)"
        );
        assert!(
            extract_acp_text(&json!({
                "type": "image",
                "mimeType": "image/png",
                "data": "iVBORw0KGgo="
            }))
            .contains("data:image/png;base64,iVBORw0KGgo=")
        );
    }

    #[test]
    fn decode_terminal_output_decodes_base64_and_strips_ansi() {
        // "/Users/test\n" 的 Base64
        assert_eq!(decode_terminal_output("L1VzZXJzL3Rlc3QK"), "/Users/test\n");
        // 带 ANSI 颜色转义的 Base64 输出
        let ansi_b64 = BASE64.encode("\x1b[32mOK\x1b[0m\r\n");
        assert_eq!(decode_terminal_output(&ansi_b64), "OK\n");
        // 普通明文不应被误解码
        assert_eq!(decode_terminal_output("done"), "done");
        assert_eq!(decode_terminal_output("plain line 1\r\nline 2"), "plain line 1\nline 2");
    }
}
