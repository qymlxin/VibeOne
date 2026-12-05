//! 纯 Rust ReAct AgentLoop 插件 (`builtin.loop.react`)。
//! 负责协调思考链、大模型插件与工具插件，并实时产出 Codex / Claude Code 风格执行轨迹。

use crate::{BoxFuture, BuiltinPlugin, LoopRunResult, PluginContext};
use serde_json::{Value, json};
use std::{sync::Arc, time::Instant};
use vibeone_protocol::{
    PluginCapability, PluginKind, PluginManifest, StepStatus, ToolCategory, TrajectoryStep,
    UsageStats, WorkspaceGitSummary,
};

pub struct ReactLoopPlugin;

fn map_tool_category(tool_name: &str) -> ToolCategory {
    let lower = tool_name.to_lowercase();
    if lower.contains("read") || lower == "fs_read" {
        ToolCategory::Read
    } else if lower.contains("search") || lower.contains("tree") || lower.contains("git") {
        ToolCategory::Search
    } else if lower.contains("shell") || lower.contains("exec") || lower.contains("cmd") {
        ToolCategory::Command
    } else if lower.contains("edit") || lower.contains("write") || lower.contains("patch") {
        ToolCategory::Edit
    } else if lower.starts_with("mcp_") || lower.contains(':') {
        ToolCategory::Mcp
    } else {
        ToolCategory::Generic
    }
}

fn summarize_tool_call(tool_name: &str, args: &Value) -> String {
    match tool_name {
        "fs_tree" => format!("扫描目录 {}", args["path"].as_str().unwrap_or(".")),
        "fs_read" => format!("读取文件 {}", args["path"].as_str().unwrap_or("")),
        "fs_search" => format!("搜索关键词 \"{}\"", args["query"].as_str().unwrap_or("")),
        "git_status" | "git_diff" => "检查 Git 分支与工作区变更".into(),
        "shell_exec" => format!("执行命令 {}", args["command"].as_str().unwrap_or("")),
        "ask_user" => format!("等待补充信息：{}", args["title"].as_str().unwrap_or("表单确认")),
        other => format!("调用工具 {other}"),
    }
}

impl BuiltinPlugin for ReactLoopPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "builtin.loop.react".into(),
            name: "ReAct Agent 引擎".into(),
            version: "0.2.0".into(),
            description: "纯 Rust 内置 ReAct 执行循环插件：流式思考、自动工具调用路由、实时 Diff 与审批/表单门控。".into(),
            kind: PluginKind::Builtin,
            capabilities: vec![PluginCapability::AgentLoop],
            enabled: true,
            entry: None,
            app_entry: None,
            permissions: Vec::new(),
            panels: Vec::new(),
            config_schema: None,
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
            if operation != "run" {
                return Err(format!("ReAct 插件不支持操作: {operation}"));
            }
            let prompt = input["prompt"]
                .as_str()
                .ok_or_else(|| "缺少 prompt 参数".to_string())?
                .to_string();

            let turn_start = Instant::now();
            let mut usage = UsageStats::default();
            let tools = ctx.list_tools().await;
            let openai_tools: Vec<Value> = tools
                .iter()
                .map(|t| {
                    json!({
                        "type": "function",
                        "function": {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters,
                        }
                    })
                })
                .collect();

            let custom_system = ctx
                .profile
                .as_ref()
                .map(|p| p.system_prompt.trim())
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    "你是 VibeOne 的工程智能体。请优先使用工具核查代码与状态，再给出准确回答。".into()
                });

            let mut messages = vec![json!({
                "role": "system",
                "content": format!(
                    "{custom_system}\n当前工作区路径：{}。",
                    ctx.workspace_path.display()
                )
            })];

            for prev in &ctx.history {
                messages.push(json!({ "role": "user", "content": prev.user_message }));
                if let Some(reply) = &prev.assistant_message {
                    messages.push(json!({ "role": "assistant", "content": reply }));
                }
            }

            let mut enriched_prompt = prompt.clone();
            if !ctx.attachments.is_empty() {
                let mut att_notes = vec!["\n[本轮附加文件]".to_string()];
                for att in &ctx.attachments {
                    if let Some(preview) = &att.preview_text {
                        att_notes.push(format!("- {} ({}):\n```\n{}\n```", att.name, att.kind, preview));
                    } else {
                        att_notes.push(format!("- {} ({}, {} bytes)", att.name, att.mime_type, att.size));
                    }
                }
                enriched_prompt.push_str(&att_notes.join("\n"));
            }
            messages.push(json!({ "role": "user", "content": enriched_prompt }));

            let mut final_text = String::new();
            let mut already_streamed = false;

            for step_idx in 1..=8 {
                if ctx.is_cancelled() {
                    return Err("任务已取消".into());
                }

                let reason_id = format!("reason-{step_idx}");
                let reason_title = if step_idx == 1 {
                    "分析请求并规划步骤".to_string()
                } else {
                    format!("综合工具反馈（第 {step_idx} 轮）")
                };
                let reason_start = Instant::now();
                ctx.emit_step(TrajectoryStep::Reasoning {
                    id: reason_id.clone(),
                    title: reason_title.clone(),
                    content: "正在分析上下文与可用工具...".into(),
                    duration_ms: 0,
                    finished: false,
                })
                .await;

                let model_resp = ctx
                    .call_model(json!({
                        "messages": messages,
                        "tools": openai_tools,
                        "reasonStepId": reason_id,
                        "reasonTitle": reason_title,
                    }))
                    .await?;

                let reason_ms = reason_start.elapsed().as_millis() as u64;
                let thought = model_resp["thought"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("已完成当前上下文评估与动作规划。")
                    .to_string();

                ctx.emit_step(TrajectoryStep::Reasoning {
                    id: reason_id,
                    title: reason_title,
                    content: thought,
                    duration_ms: reason_ms,
                    finished: true,
                })
                .await;

                usage.input_tokens += model_resp["usage"]["inputTokens"].as_u64().unwrap_or(0);
                usage.output_tokens += model_resp["usage"]["outputTokens"].as_u64().unwrap_or(0);

                let tool_calls = model_resp["toolCalls"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();

                if tool_calls.is_empty() {
                    final_text = model_resp["content"].as_str().unwrap_or("").to_string();
                    already_streamed = model_resp["streamed"].as_bool().unwrap_or(false);
                    break;
                }

                let raw_calls: Vec<Value> = tool_calls
                    .iter()
                    .map(|call| {
                        json!({
                            "id": call["id"],
                            "type": "function",
                            "function": {
                                "name": call["name"],
                                "arguments": call["arguments"].to_string(),
                            }
                        })
                    })
                    .collect();
                messages.push(json!({
                    "role": "assistant",
                    "content": Value::Null,
                    "tool_calls": raw_calls,
                }));

                for (call_idx, call) in tool_calls.iter().enumerate() {
                    if ctx.is_cancelled() {
                        return Err("任务已取消".into());
                    }
                    let tool_name = call["name"].as_str().unwrap_or("unknown").to_string();
                    let call_id = call["id"]
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| format!("step-{step_idx}-tool-{call_idx}"));
                    let args = call["arguments"].clone();
                    let category = map_tool_category(&tool_name);
                    let summary = summarize_tool_call(&tool_name, &args);

                    ctx.emit_step(TrajectoryStep::ToolCall {
                        id: call_id.clone(),
                        tool_name: tool_name.clone(),
                        category,
                        summary: summary.clone(),
                        input: args.clone(),
                        output: None,
                        exit_code: None,
                        duration_ms: 0,
                        status: StepStatus::Running,
                    })
                    .await;

                    usage.tool_calls += 1;
                    let tool_start = Instant::now();
                    let tool_res = ctx.call_tool(&tool_name, args).await;
                    let tool_ms = tool_start.elapsed().as_millis() as u64;

                    match tool_res {
                        Ok(val) => {
                            let exit_code = val["exitCode"].as_i64().map(|v| v as i32);
                            let formatted = serde_json::to_string_pretty(&val)
                                .unwrap_or_else(|_| val.to_string());
                            let output_text = if tool_name == "shell_exec" {
                                let stdout = val["stdout"].as_str().unwrap_or("");
                                let stderr = val["stderr"].as_str().unwrap_or("");
                                match (stdout.is_empty(), stderr.is_empty()) {
                                    (false, true) => stdout.to_string(),
                                    (true, false) => stderr.to_string(),
                                    (false, false) => format!("{stdout}\n{stderr}"),
                                    (true, true) => "（命令无标准输出）".to_string(),
                                }
                            } else {
                                formatted.chars().take(4000).collect()
                            };

                            ctx.emit_step(TrajectoryStep::ToolCall {
                                id: call_id.clone(),
                                tool_name: tool_name.clone(),
                                category,
                                summary,
                                input: call["arguments"].clone(),
                                output: Some(output_text),
                                exit_code,
                                duration_ms: tool_ms,
                                status: if exit_code.unwrap_or(0) == 0 {
                                    StepStatus::Completed
                                } else {
                                    StepStatus::Failed
                                },
                            })
                            .await;

                            if (tool_name == "git_status" || tool_name == "git_diff")
                                && let Ok(git) = serde_json::from_value::<WorkspaceGitSummary>(val.clone())
                            {
                                for (diff_idx, ch) in git.changes.into_iter().take(3).enumerate() {
                                    if !ch.diff.is_empty() {
                                        ctx.emit_step(TrajectoryStep::FileDiff {
                                            id: format!("{call_id}-diff-{diff_idx}"),
                                            path: ch.path,
                                            additions: ch.additions,
                                            deletions: ch.deletions,
                                            diff: ch.diff,
                                            status: StepStatus::Completed,
                                        })
                                        .await;
                                    }
                                }
                            }

                            messages.push(json!({
                                "role": "tool",
                                "tool_call_id": call_id,
                                "name": tool_name,
                                "content": formatted,
                            }));
                        }
                        Err(err) => {
                            ctx.emit_step(TrajectoryStep::ToolCall {
                                id: call_id.clone(),
                                tool_name: tool_name.clone(),
                                category,
                                summary,
                                input: call["arguments"].clone(),
                                output: Some(err.clone()),
                                exit_code: Some(1),
                                duration_ms: tool_ms,
                                status: StepStatus::Failed,
                            })
                            .await;

                            messages.push(json!({
                                "role": "tool",
                                "tool_call_id": call_id,
                                "name": tool_name,
                                "content": format!("工具执行失败: {err}"),
                            }));
                        }
                    }
                }
            }

            if final_text.is_empty() {
                final_text = "已完成工具调研与执行，请查看上方执行轨迹详情。".into();
                already_streamed = false;
            }

            if !already_streamed {
                let chars: Vec<char> = final_text.chars().collect();
                for chunk in chars.chunks(10) {
                    if ctx.is_cancelled() {
                        break;
                    }
                    let text_chunk: String = chunk.iter().collect();
                    ctx.emit_assistant_delta(text_chunk).await;
                    tokio::time::sleep(std::time::Duration::from_millis(14)).await;
                }
            }

            usage.duration_ms = turn_start.elapsed().as_millis() as u64;
            serde_json::to_value(LoopRunResult {
                assistant_message: final_text,
                usage,
            })
            .map_err(|e| e.to_string())
        })
    }
}
