//! ACP v2 Coding Agent 插件 (`builtin.loop.acp`)。
//! 封装 `vibeone-agent-client`，支持思考流、工具调用、权限审批以及补充输入表单的统一轨迹映射。

use crate::{BoxFuture, BuiltinPlugin, LoopRunResult, PluginContext};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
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
                    probe(PathBuf::from(command), args)
                        .await
                        .map_err(|code| format!("ACP 探测失败，错误码 {code}"))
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
                                    title: "ACP Agent 思考过程".into(),
                                    content: accumulated,
                                    duration_ms: 0,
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
                                .unwrap_or("ACP 工具调用")
                                .to_string();
                            let status = match update["status"].as_str() {
                                Some("completed") => StepStatus::Completed,
                                Some("failed") => StepStatus::Failed,
                                _ => StepStatus::Running,
                            };
                            if update["sessionUpdate"] == "tool_call" {
                                *tools.lock().expect("tools poisoned") += 1;
                            }
                            ctx.emit_step(TrajectoryStep::ToolCall {
                                id: call_id,
                                tool_name: title.clone(),
                                category: ToolCategory::Generic,
                                summary: title,
                                input: update["rawInput"].clone(),
                                output: update["rawOutput"]
                                    .as_str()
                                    .map(str::to_owned)
                                    .or_else(|| {
                                        (!update["rawOutput"].is_null())
                                            .then(|| update["rawOutput"].to_string())
                                    }),
                                exit_code: None,
                                duration_ms: 0,
                                status,
                            })
                            .await;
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

    let session = AgentSession::connect_with_interactions(
        PathBuf::from(command),
        args,
        ctx.workspace_path.clone(),
        sink,
        interactions,
    )
    .await?;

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
