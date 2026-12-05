//! ACP v2 Coding Agent 插件 (`builtin.loop.acp`)。
//! 封装 `vibeone-agent-client`，内置按会话复用的长驻进程池，
//! 完整支持流式思考、流式正文、工具调用实时输出、计划更新、权限审批与补充输入表单。

use crate::{BoxFuture, BuiltinPlugin, LoopRunResult, PluginContext};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Instant,
};
use tokio::sync::{Mutex as AsyncMutex, Notify};
use vibeone_agent_client::{AgentInteractions, AgentSession, event_sink, probe};
use vibeone_protocol::{
    ApprovalDecision, InputFieldSpec, PluginCapability, PluginKind, PluginManifest, RiskLevel,
    StepStatus, ToolCategory, TrajectoryStep, UsageStats,
};

pub struct AcpLoopPlugin;

/// 正在运行的单轮 ACP 回调上下文（挂载在长驻会话槽上，支持多轮无缝切换）。
struct ActiveTurnRouter {
    ctx: Arc<PluginContext>,
    started: Instant,
    reply_buf: Mutex<String>,
    thought_buf: Mutex<String>,
    tool_outputs: Mutex<HashMap<String, String>>,
    tool_titles: Mutex<HashMap<String, (String, ToolCategory)>>,
    tool_count: Mutex<u32>,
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
    /// 保证同一会话内的多轮请求串行发送到同一个长驻 ACP 进程
    turn_lock: Arc<AsyncMutex<()>>,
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

/// 兼容 ACP v2 所有文本载荷结构：字符串、`{"text":"..."}` 或内容块数组 `[{"type":"text","text":"..."}]`
fn extract_acp_text(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return s.to_string();
    }
    if let Some(s) = value["text"].as_str() {
        return s.to_string();
    }
    if let Some(s) = value["content"]["text"].as_str() {
        return s.to_string();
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

fn classify_acp_tool(kind_str: &str, title: &str) -> ToolCategory {
    match kind_str {
        "read" => ToolCategory::Read,
        "search" => ToolCategory::Search,
        "execute" => ToolCategory::Command,
        "edit" | "delete" | "move" => ToolCategory::Edit,
        _ => {
            let lower = title.to_lowercase();
            if lower.contains("read") || lower.contains("查看") {
                ToolCategory::Read
            } else if lower.contains("bash")
                || lower.contains("shell")
                || lower.contains("command")
                || lower.contains("exec")
            {
                ToolCategory::Command
            } else if lower.contains("edit") || lower.contains("write") {
                ToolCategory::Edit
            } else if lower.contains("search") || lower.contains("grep") {
                ToolCategory::Search
            } else {
                ToolCategory::Generic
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

async fn get_or_connect_session(
    session_id: &str,
    command: &str,
    args: &[String],
    workspace: &Path,
    ctx: &Arc<PluginContext>,
) -> Result<Arc<PooledAcpSession>, String> {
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

    // 首次连接提示，让用户立刻看到正在启动外部 ACP 进程
    ctx.emit_step(TrajectoryStep::Notice {
        id: "acp-connect".into(),
        level: "info".into(),
        message: format!("正在建立 {command} 长驻会话连接（后续对话将直接复用，无需等待）…"),
    })
    .await;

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
                                router.observed_active.store(true, Ordering::SeqCst);
                                let accumulated = {
                                    let mut guard =
                                        router.thought_buf.lock().expect("thought poisoned");
                                    if update["sessionUpdate"] == "agent_thought_chunk" {
                                        guard.push_str(&text);
                                    } else {
                                        *guard = text;
                                    }
                                    guard.clone()
                                };
                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::Reasoning {
                                        id: "acp-thought".into(),
                                        title: "思考过程".into(),
                                        content: accumulated,
                                        duration_ms: router.started.elapsed().as_millis() as u64,
                                        finished: false,
                                    })
                                    .await;
                            }
                        }
                        Some("agent_message_chunk") => {
                            let text = extract_acp_text(&update["content"]);
                            if !text.is_empty() {
                                router.observed_active.store(true, Ordering::SeqCst);
                                router
                                    .reply_buf
                                    .lock()
                                    .expect("reply poisoned")
                                    .push_str(&text);
                                router.ctx.emit_assistant_delta(text).await;
                            }
                        }
                        Some("agent_message") => {
                            let full_text = extract_acp_text(&update["content"]);
                            if !full_text.is_empty() {
                                router.observed_active.store(true, Ordering::SeqCst);
                                let delta_to_emit = {
                                    let mut guard =
                                        router.reply_buf.lock().expect("reply poisoned");
                                    if let Some(rest) = full_text.strip_prefix(guard.as_str()) {
                                        let rest_owned = rest.to_string();
                                        guard.push_str(&rest_owned);
                                        rest_owned
                                    } else if guard.is_empty() {
                                        *guard = full_text.clone();
                                        full_text
                                    } else {
                                        String::new()
                                    }
                                };
                                if !delta_to_emit.is_empty() {
                                    router.ctx.emit_assistant_delta(delta_to_emit).await;
                                }
                            }
                        }
                        Some("tool_call" | "tool_call_update") => {
                            router.observed_active.store(true, Ordering::SeqCst);
                            let call_id = update["toolCallId"]
                                .as_str()
                                .unwrap_or("acp-tool")
                                .to_string();
                            let title = update["title"]
                                .as_str()
                                .unwrap_or("工具调用")
                                .to_string();
                            let kind_str = update["kind"].as_str().unwrap_or("");
                            let category = classify_acp_tool(kind_str, &title);
                            router
                                .tool_titles
                                .lock()
                                .expect("tool_titles poisoned")
                                .insert(call_id.clone(), (title.clone(), category));

                            let status = match update["status"].as_str() {
                                Some("completed") => StepStatus::Completed,
                                Some("failed") => StepStatus::Failed,
                                _ => StepStatus::Running,
                            };
                            if update["sessionUpdate"] == "tool_call" {
                                *router.tool_count.lock().expect("tools poisoned") += 1;
                            }

                            let extracted = update["rawOutput"]
                                .as_str()
                                .map(str::to_owned)
                                .or_else(|| {
                                    (!update["rawOutput"].is_null())
                                        .then(|| update["rawOutput"].to_string())
                                })
                                .or_else(|| {
                                    let t = extract_acp_text(&update["content"]);
                                    (!t.is_empty()).then_some(t)
                                });

                            let merged_output = {
                                let mut out_map =
                                    router.tool_outputs.lock().expect("tool_outputs poisoned");
                                if let Some(out) = extracted {
                                    out_map.insert(call_id.clone(), out.clone());
                                    Some(out)
                                } else {
                                    out_map.get(&call_id).cloned()
                                }
                            };

                            router
                                .ctx
                                .emit_step(TrajectoryStep::ToolCall {
                                    id: call_id,
                                    tool_name: title.clone(),
                                    category,
                                    summary: title,
                                    input: update["rawInput"].clone(),
                                    output: merged_output,
                                    exit_code: None,
                                    duration_ms: 0,
                                    status,
                                })
                                .await;
                        }
                        Some("tool_call_content_chunk") => {
                            router.observed_active.store(true, Ordering::SeqCst);
                            let call_id = update["toolCallId"]
                                .as_str()
                                .unwrap_or("acp-tool")
                                .to_string();
                            let chunk_text = extract_acp_text(&update["content"]);
                            if !chunk_text.is_empty() {
                                let merged = {
                                    let mut out_map =
                                        router.tool_outputs.lock().expect("tool_outputs poisoned");
                                    let entry = out_map.entry(call_id.clone()).or_default();
                                    entry.push_str(&chunk_text);
                                    entry.clone()
                                };
                                let (title, category) = router
                                    .tool_titles
                                    .lock()
                                    .expect("tool_titles poisoned")
                                    .get(&call_id)
                                    .cloned()
                                    .unwrap_or_else(|| ("工具调用".into(), ToolCategory::Generic));
                                router
                                    .ctx
                                    .emit_step(TrajectoryStep::ToolCall {
                                        id: call_id,
                                        tool_name: title.clone(),
                                        category,
                                        summary: title,
                                        input: Value::Null,
                                        output: Some(merged),
                                        exit_code: None,
                                        duration_ms: 0,
                                        status: StepStatus::Running,
                                    })
                                    .await;
                            }
                        }
                        Some("plan" | "plan_update") => {
                            let entries = update["entries"]
                                .as_array()
                                .or_else(|| update["plan"]["entries"].as_array());
                            if let Some(entries) = entries {
                                let lines: Vec<String> = entries
                                    .iter()
                                    .filter_map(|e| {
                                        let content = e["content"].as_str()?;
                                        let mark = match e["status"].as_str() {
                                            Some("completed") => "✓",
                                            Some("in_progress") => "●",
                                            _ => "○",
                                        };
                                        Some(format!("{mark} {content}"))
                                    })
                                    .collect();
                                if !lines.is_empty() {
                                    router
                                        .ctx
                                        .emit_step(TrajectoryStep::Notice {
                                            id: "acp-plan".into(),
                                            level: "info".into(),
                                            message: format!("执行计划：\n{}", lines.join("\n")),
                                        })
                                        .await;
                                }
                            }
                        }
                        Some("state_update") => match update["state"].as_str() {
                            Some("idle") => {
                                // 仅在观察到本次 prompt 已进入执行状态（或明确携带 stopReason）后才结束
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

    ctx.emit_step(TrajectoryStep::Notice {
        id: "acp-connect".into(),
        level: "info".into(),
        message: format!("已连接 {command} 长驻会话，开始实时流式响应"),
    })
    .await;

    let pooled = Arc::new(PooledAcpSession {
        key: pool_key,
        session,
        interactions,
        active_turn,
        connected,
        turn_lock: Arc::new(AsyncMutex::new(())),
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
        started,
        reply_buf: Mutex::new(String::new()),
        thought_buf: Mutex::new(String::new()),
        tool_outputs: Mutex::new(HashMap::new()),
        tool_titles: Mutex::new(HashMap::new()),
        tool_count: Mutex::new(0),
        observed_active: AtomicBool::new(false),
        done_notify: Arc::new(Notify::new()),
        error_slot: Mutex::new(None),
    });

    *pooled.active_turn.lock().expect("active_turn poisoned") = Some(Arc::clone(&router));

    let prompt_result = pooled.session.prompt(&prompt).await;
    if let Err(err) = prompt_result {
        *pooled.active_turn.lock().expect("active_turn poisoned") = None;
        pooled.connected.store(false, Ordering::SeqCst);
        let mut pool = session_pool().lock().await;
        pool.remove(&ctx.session_id);
        return Err(err);
    }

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

    *pooled.active_turn.lock().expect("active_turn poisoned") = None;
    let _ = &pooled.interactions;

    if !pooled.connected.load(Ordering::SeqCst) {
        let mut pool = session_pool().lock().await;
        pool.remove(&ctx.session_id);
    }

    if let Some(err) = router.error_slot.lock().expect("error poisoned").take() {
        return Err(err);
    }

    let final_thought = router.thought_buf.lock().expect("thought poisoned").clone();
    if !final_thought.is_empty() {
        ctx.emit_step(TrajectoryStep::Reasoning {
            id: "acp-thought".into(),
            title: "思考过程".into(),
            content: final_thought,
            duration_ms: started.elapsed().as_millis() as u64,
            finished: true,
        })
        .await;
    }

    let assistant_message = router.reply_buf.lock().expect("reply poisoned").clone();
    let usage = UsageStats {
        duration_ms: started.elapsed().as_millis() as u64,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: *router.tool_count.lock().expect("tools poisoned"),
    };

    serde_json::to_value(LoopRunResult {
        assistant_message,
        usage,
    })
    .map_err(|e| e.to_string())
}

/// 解析外部 ACP 可执行命令路径，兼容以下来源：
/// 1. 绝对路径或带路径分隔符的相对路径；
/// 2. 工作区 / 当前目录 / 可执行文件祖先目录中的 `node_modules/.bin/<cmd>`；
/// 3. `~/.vibeone/node_modules/.bin/<cmd>`；
/// 4. 系统 `PATH`、NVM (`~/.nvm/versions/node/*/bin`)、`~/.node/node_global/bin`、Homebrew (`/opt/homebrew/bin`)。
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
    fn extract_acp_text_supports_object_and_array_content() {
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
    }
}
