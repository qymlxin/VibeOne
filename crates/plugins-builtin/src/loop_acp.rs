//! ACP v2 Coding Agent 插件 (`builtin.loop.acp`)。
//! 封装 `vibeone-agent-client`，支持思考流、工具调用、权限审批以及补充输入表单的统一轨迹映射。

use crate::{BoxFuture, BuiltinPlugin, LoopRunResult, PluginContext};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Instant,
};
use tokio::sync::Notify;
use vibeone_agent_client::{AgentInteractions, AgentSession, event_sink, probe};
use vibeone_protocol::{
    ApprovalDecision, InputFieldSpec, PluginCapability, PluginKind, PluginManifest, RiskLevel,
    StepStatus, ToolCategory, TrajectoryStep, UsageStats,
};

pub struct AcpLoopPlugin;

impl BuiltinPlugin for AcpLoopPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "builtin.loop.acp".into(),
            name: "ACP 外部 Coding Agent".into(),
            version: "0.2.0".into(),
            description: "通过 ACP v2 协议接入 Claude Code ACP、Codex ACP 等外部 Coding Agent，并将事件统一映射到执行轨迹。".into(),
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
                        .map_err(|code| format!("ACP 探测失败（错误码 {code}），请确认已登录并安装对应 CLI"))
                }
                "run" => run_acp_turn(input, ctx, &fallback_cmd, &fallback_args).await,
                other => Err(format!("ACP 插件不支持操作: {other}")),
            }
        })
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
    let interactions = Arc::new(AgentInteractions::default());
    let interactions_for_sink = Arc::clone(&interactions);
    let ctx_for_sink = Arc::clone(&ctx);
    let reply_buf = Arc::new(Mutex::new(String::new()));
    let thought_buf = Arc::new(Mutex::new(String::new()));
    let tool_count = Arc::new(Mutex::new(0_u32));
    let done_notify = Arc::new(Notify::new());
    let error_slot = Arc::new(Mutex::new(None::<String>));

    let reply_sink = Arc::clone(&reply_buf);
    let thought_sink = Arc::clone(&thought_buf);
    let tool_count_sink = Arc::clone(&tool_count);
    let done_sink = Arc::clone(&done_notify);
    let error_sink = Arc::clone(&error_slot);

    let sink = event_sink(move |event| {
        let ctx = Arc::clone(&ctx_for_sink);
        let interactions = Arc::clone(&interactions_for_sink);
        let reply = Arc::clone(&reply_sink);
        let thought = Arc::clone(&thought_sink);
        let tools = Arc::clone(&tool_count_sink);
        let done = Arc::clone(&done_sink);
        let err_slot = Arc::clone(&error_sink);

        async move {
            match event["type"].as_str() {
                Some("update") => {
                    let update = &event["notification"]["update"];
                    match update["sessionUpdate"].as_str() {
                        Some("agent_thought_chunk") => {
                            if let Some(chunk) = update["content"]["text"].as_str() {
                                let accumulated = {
                                    let mut guard = thought.lock().expect("thought poisoned");
                                    guard.push_str(chunk);
                                    guard.clone()
                                };
                                ctx.emit_step(TrajectoryStep::Reasoning {
                                    id: "acp-thought".into(),
                                    title: "思考过程".into(),
                                    content: accumulated,
                                    duration_ms: started.elapsed().as_millis() as u64,
                                    finished: false,
                                })
                                .await;
                            }
                        }
                        Some("agent_message_chunk") => {
                            if let Some(chunk) = update["content"]["text"].as_str() {
                                reply.lock().expect("reply poisoned").push_str(chunk);
                                ctx.emit_assistant_delta(chunk).await;
                            }
                        }
                        Some("tool_call" | "tool_call_update") => {
                            let call_id = update["toolCallId"]
                                .as_str()
                                .unwrap_or("acp-tool")
                                .to_string();
                            let title = update["title"]
                                .as_str()
                                .unwrap_or("工具调用")
                                .to_string();
                            let kind_str = update["kind"].as_str().unwrap_or("");
                            let category = match kind_str {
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
                            };
                            let status = match update["status"].as_str() {
                                Some("completed") => StepStatus::Completed,
                                Some("failed") => StepStatus::Failed,
                                _ => StepStatus::Running,
                            };
                            if update["sessionUpdate"] == "tool_call" {
                                *tools.lock().expect("tools poisoned") += 1;
                            }
                            // 优先提取 rawOutput，若为空则提取 ACP content 数组中的文本/终端输出
                            let output = update["rawOutput"]
                                .as_str()
                                .map(str::to_owned)
                                .or_else(|| {
                                    (!update["rawOutput"].is_null())
                                        .then(|| update["rawOutput"].to_string())
                                })
                                .or_else(|| {
                                    update["content"].as_array().map(|arr| {
                                        arr.iter()
                                            .filter_map(|item| {
                                                item["content"]["text"]
                                                    .as_str()
                                                    .or_else(|| item["text"].as_str())
                                            })
                                            .collect::<Vec<_>>()
                                            .join("\n")
                                    }).filter(|s| !s.is_empty())
                                });
                            ctx.emit_step(TrajectoryStep::ToolCall {
                                id: call_id,
                                tool_name: title.clone(),
                                category,
                                summary: title,
                                input: update["rawInput"].clone(),
                                output,
                                exit_code: None,
                                duration_ms: 0,
                                status,
                            })
                            .await;
                        }
                        Some("plan") => {
                            if let Some(entries) = update["entries"].as_array() {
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
                                    ctx.emit_step(TrajectoryStep::Notice {
                                        id: "acp-plan".into(),
                                        level: "info".into(),
                                        message: format!("执行计划：\n{}", lines.join("\n")),
                                    })
                                    .await;
                                }
                            }
                        }
                        Some("state_update") if update["state"] == "idle" => {
                            done.notify_one();
                        }
                        _ => {}
                    }
                }
                Some("permission") => {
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
                                .find(|o| matches!(o["kind"].as_str(), Some("allow_once" | "allow_always")))
                                .or_else(|| opts.first())
                        })
                        .and_then(|o| o["optionId"].as_str())
                        .map(str::to_owned);
                    let deny_opt = req["options"]
                        .as_array()
                        .and_then(|opts| {
                            opts.iter()
                                .find(|o| matches!(o["kind"].as_str(), Some("reject_once" | "reject_always")))
                        })
                        .and_then(|o| o["optionId"].as_str())
                        .map(str::to_owned);

                    let ctx_wait = Arc::clone(&ctx);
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
                            ApprovalDecision::ApproveOnce | ApprovalDecision::ApproveAlways => first_allow,
                            ApprovalDecision::Deny => deny_opt,
                        };
                        if let Some(opt_id) = chosen {
                            let _ = interactions.decide(&perm_id, &opt_id);
                        }
                    });
                }
                Some("input") => {
                    let input_id = event["id"].as_str().unwrap_or("").to_string();
                    let req = &event["request"];
                    let message = req["message"]
                        .as_str()
                        .unwrap_or("ACP Agent 请求补充输入")
                        .to_string();
                    let fields = schema_to_fields(&req["requestedSchema"]);
                    let ctx_wait = Arc::clone(&ctx);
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
                    if let Some(err) = event["error"].as_str() {
                        *err_slot.lock().expect("error poisoned") = Some(err.to_string());
                    }
                    done.notify_one();
                }
                _ => {}
            }
            Ok(())
        }
    });

    let (resolved_cmd, resolved_args) =
        resolve_acp_command(&command, &args, &ctx.workspace_path)?;

    let session = AgentSession::connect_with_interactions(
        resolved_cmd,
        resolved_args,
        ctx.workspace_path.clone(),
        sink,
        interactions,
    )
    .await
    .map_err(|e| format!("启动 ACP 进程（{command}）失败：{e}"))?;

    let prompt_result = session.prompt(&prompt).await;
    if let Err(err) = prompt_result {
        session.shutdown().await;
        return Err(err);
    }

    loop {
        if ctx.is_cancelled() {
            let _ = session.cancel();
            session.shutdown().await;
            return Err("任务已取消".into());
        }
        tokio::select! {
            _ = done_notify.notified() => break,
            _ = tokio::time::sleep(std::time::Duration::from_millis(120)) => {}
        }
    }

    session.shutdown().await;
    if let Some(err) = error_slot.lock().expect("error poisoned").take() {
        return Err(err);
    }

    let final_thought = thought_buf.lock().expect("thought poisoned").clone();
    if !final_thought.is_empty() {
        ctx.emit_step(TrajectoryStep::Reasoning {
            id: "acp-thought".into(),
            title: "ACP Agent 思考过程".into(),
            content: final_thought,
            duration_ms: started.elapsed().as_millis() as u64,
            finished: true,
        })
        .await;
    }

    let assistant_message = reply_buf.lock().expect("reply poisoned").clone();
    let usage = UsageStats {
        duration_ms: started.elapsed().as_millis() as u64,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: *tool_count.lock().expect("tools poisoned"),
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
///
/// 若目标是 Node.js 脚本（如 `.bin/codex-acp`、`.bin/claude-agent-acp`），则自动使用绝对路径的 `node`
/// 包装启动，避免 macOS GUI 进程未继承 shell PATH 导致 `No such file or directory (os error 2)`。
pub fn resolve_acp_command(
    command: &str,
    args: &[String],
    workspace: &Path,
) -> Result<(PathBuf, Vec<String>), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("ACP 命令不能为空".into());
    }

    // 1. 若明确是文件路径，直接校验
    let raw_path = PathBuf::from(trimmed);
    let candidate = if trimmed.contains(std::path::MAIN_SEPARATOR) || trimmed.contains('/') {
        let p = if raw_path.is_absolute() {
            raw_path
        } else {
            workspace.join(raw_path)
        };
        if p.is_file() {
            Some(p)
        } else {
            None
        }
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

    // 若目标是 Node 脚本或 npm `.bin` 包装脚本，优先用绝对路径的 `node` 执行
    if is_node_script(&resolved) {
        if let Some(node_bin) = find_node_binary() {
            let mut next_args = Vec::with_capacity(args.len() + 1);
            next_args.push(resolved.to_string_lossy().to_string());
            next_args.extend(args.iter().cloned());
            return Ok((node_bin, next_args));
        }
    }

    Ok((resolved, args.to_vec()))
}

fn locate_command_binary(name: &str, workspace: &Path) -> Option<PathBuf> {
    let bin_names: Vec<String> = if cfg!(windows) {
        vec![format!("{name}.cmd"), format!("{name}.exe"), name.to_string()]
    } else {
        vec![name.to_string()]
    };

    // 1. 从工作区、当前目录、当前可执行文件目录向上查找 `node_modules/.bin/<name>`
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

    // 2. 检查 `~/.vibeone/node_modules/.bin`
    if let Some(home) = home_dir() {
        let vibeone_bin = home.join(".vibeone").join("node_modules").join(".bin");
        for bn in &bin_names {
            let p = vibeone_bin.join(bn);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    // 3. 系统 PATH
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

    // 4. 常见用户全局 bin 目录（解决 macOS GUI 应用未继承 shell PATH 的问题）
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
        // NVM 版本目录（按版本倒序，优先新版本）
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
    // 读取首行判断是否包含 `#!/usr/bin/env node`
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
}
