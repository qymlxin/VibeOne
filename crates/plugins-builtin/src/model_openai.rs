//! 纯 Rust OpenAI / DeepSeek / Ollama 兼容模型提供者插件 (`builtin.model.openai`)。
//! 优先读取会话绑定的 `AgentProfile`；未配置外部 API Key 且非本地 Ollama 地址时，自动切换为本地工作区多步演示规划模式。

use crate::{BoxFuture, BuiltinPlugin, PluginContext};
use reqwest::Client;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use vibeone_protocol::{PluginCapability, PluginKind, PluginManifest};

pub struct OpenAiModelPlugin {
    client: Client,
}

impl OpenAiModelPlugin {
    pub fn new() -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(90))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self { client }
    }

    fn is_local_endpoint(base_url: &str) -> bool {
        let lower = base_url.to_lowercase();
        lower.contains("127.0.0.1") || lower.contains("localhost")
    }
}

impl Default for OpenAiModelPlugin {
    fn default() -> Self {
        Self::new()
    }
}

impl BuiltinPlugin for OpenAiModelPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "builtin.model.openai".into(),
            name: "OpenAI 兼容模型".into(),
            version: "0.2.0".into(),
            description: "内置纯 Rust OpenAI / DeepSeek / Ollama Chat Completions 提供者；未配置密钥时自动切换为本地工作区智能演示模式。".into(),
            kind: PluginKind::Builtin,
            capabilities: vec![PluginCapability::ModelProvider],
            enabled: true,
            entry: None,
            app_entry: None,
            permissions: vec!["network.outbound".into()],
            panels: Vec::new(),
            config_schema: Some(json!({
                "type": "object",
                "properties": {
                    "modelBaseUrl": { "type": "string", "title": "API Base URL" },
                    "modelApiKey": { "type": "string", "title": "API Key" },
                    "modelName": { "type": "string", "title": "模型名称" }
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
            if operation != "chat" {
                return Err(format!("模型插件不支持操作: {operation}"));
            }

            let raw_api_key = ctx
                .profile
                .as_ref()
                .map(|p| p.api_key.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| ctx.config.model_api_key.trim());
            let raw_base_url = ctx
                .profile
                .as_ref()
                .map(|p| p.base_url.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| ctx.config.model_base_url.trim());
            let model_name = ctx
                .profile
                .as_ref()
                .map(|p| p.model_name.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| ctx.config.model_name.trim());

            let base_url = raw_base_url.trim_end_matches('/');

            // 若未填写 API Key 且非本地 Ollama/vLLM 端点，则走确定性本地工作区多步演示模式
            if raw_api_key.is_empty() && !Self::is_local_endpoint(base_url) {
                return Ok(run_offline_local_planner(&input));
            }

            let endpoint = format!("{base_url}/chat/completions");
            let reason_step_id = input["reasonStepId"]
                .as_str()
                .unwrap_or("reason-stream")
                .to_string();
            let reason_title = input["reasonTitle"]
                .as_str()
                .unwrap_or("分析请求并思考")
                .to_string();
            let mut body = json!({
                "model": model_name,
                "messages": input["messages"],
                "temperature": 0.2,
                "stream": true,
                "stream_options": { "include_usage": true },
            });
            if let Some(tools) = input["tools"].as_array()
                && !tools.is_empty()
            {
                body["tools"] = Value::Array(tools.clone());
            }

            let mut req = self.client.post(&endpoint).json(&body);
            if !raw_api_key.is_empty() {
                req = req.bearer_auth(raw_api_key);
            }

            let mut resp = req
                .send()
                .await
                .map_err(|e| format!("请求模型接口失败 ({endpoint}): {e}"))?;
            let status = resp.status();
            if !status.is_success() {
                let text = resp.text().await.unwrap_or_default();
                let err_msg = serde_json::from_str::<Value>(&text)
                    .ok()
                    .and_then(|v| v["error"]["message"].as_str().map(str::to_owned))
                    .unwrap_or_else(|| {
                        if text.is_empty() {
                            "模型服务返回异常状态".into()
                        } else {
                            text.chars().take(300).collect()
                        }
                    });
                return Err(format!("模型服务错误 ({status}): {err_msg}"));
            }

            let is_sse = resp
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|ct| ct.contains("text/event-stream"));

            if !is_sse {
                // 兼容个别不支持 SSE 的代理接口
                let payload: Value = resp
                    .json()
                    .await
                    .map_err(|e| format!("解析模型响应失败: {e}"))?;
                let choice = payload["choices"]
                    .as_array()
                    .and_then(|arr| arr.first())
                    .ok_or_else(|| "模型未返回有效 choice".to_string())?;
                let msg = &choice["message"];
                let thought = msg["reasoning_content"]
                    .as_str()
                    .or_else(|| msg["reasoning"].as_str())
                    .unwrap_or("")
                    .to_string();
                let content = msg["content"].as_str().unwrap_or("").to_string();
                let tool_calls = normalize_openai_tool_calls(&msg["tool_calls"]);
                let usage = json!({
                    "inputTokens": payload["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
                    "outputTokens": payload["usage"]["completion_tokens"].as_u64().unwrap_or(0),
                });
                return Ok(json!({
                    "thought": thought,
                    "content": content,
                    "toolCalls": tool_calls,
                    "usage": usage,
                    "streamed": false,
                }));
            }

            // 真正 SSE 逐块流式解析：边收边推思考流与正文 delta
            let stream_start = std::time::Instant::now();
            let mut buffer = String::new();
            let mut thought = String::new();
            let mut content = String::new();
            let mut input_tokens = 0_u64;
            let mut output_tokens = 0_u64;
            let mut tool_acc: std::collections::BTreeMap<usize, (String, String, String)> =
                std::collections::BTreeMap::new();

            while let Some(chunk) = resp
                .chunk()
                .await
                .map_err(|e| format!("读取模型流式响应失败: {e}"))?
            {
                if ctx.is_cancelled() {
                    return Err("任务已取消".into());
                }
                buffer.push_str(&String::from_utf8_lossy(&chunk));
                while let Some(nl_idx) = buffer.find('\n') {
                    let line = buffer[..nl_idx].trim().to_string();
                    buffer.drain(..=nl_idx);
                    if line.is_empty() || line.starts_with(':') {
                        continue;
                    }
                    let Some(data) = line.strip_prefix("data:") else {
                        continue;
                    };
                    let data = data.trim();
                    if data == "[DONE]" {
                        break;
                    }
                    let Ok(frame) = serde_json::from_str::<Value>(data) else {
                        continue;
                    };
                    if let Some(u) = frame.get("usage").filter(|v| v.is_object()) {
                        input_tokens = u["prompt_tokens"].as_u64().unwrap_or(input_tokens);
                        output_tokens = u["completion_tokens"].as_u64().unwrap_or(output_tokens);
                    }
                    let Some(delta) = frame["choices"]
                        .as_array()
                        .and_then(|arr| arr.first())
                        .and_then(|c| c.get("delta"))
                    else {
                        continue;
                    };

                    if let Some(rc) = delta["reasoning_content"]
                        .as_str()
                        .or_else(|| delta["reasoning"].as_str())
                        .filter(|s| !s.is_empty())
                    {
                        thought.push_str(rc);
                        ctx.emit_step(vibeone_protocol::TrajectoryStep::Reasoning {
                            id: reason_step_id.clone(),
                            title: reason_title.clone(),
                            content: thought.clone(),
                            duration_ms: stream_start.elapsed().as_millis() as u64,
                            finished: false,
                        })
                        .await;
                    }

                    if let Some(text) = delta["content"].as_str().filter(|s| !s.is_empty()) {
                        content.push_str(text);
                        ctx.emit_assistant_delta(text).await;
                    }

                    if let Some(tc_arr) = delta["tool_calls"].as_array() {
                        for tc in tc_arr {
                            let idx = tc["index"].as_u64().unwrap_or(0) as usize;
                            let entry = tool_acc.entry(idx).or_insert_with(|| {
                                (format!("call-{idx}"), String::new(), String::new())
                            });
                            if let Some(id) = tc["id"].as_str().filter(|s| !s.is_empty()) {
                                entry.0 = id.to_string();
                            }
                            if let Some(name) =
                                tc["function"]["name"].as_str().filter(|s| !s.is_empty())
                            {
                                entry.1.push_str(name);
                            }
                            if let Some(args_chunk) = tc["function"]["arguments"].as_str() {
                                entry.2.push_str(args_chunk);
                            }
                        }
                    }
                }
            }

            let tool_calls: Vec<Value> = tool_acc
                .into_values()
                .filter(|(_, name, _)| !name.is_empty())
                .map(|(id, name, args_str)| {
                    let parsed_args = serde_json::from_str::<Value>(&args_str)
                        .unwrap_or_else(|_| json!({ "raw": args_str }));
                    json!({
                        "id": id,
                        "name": name,
                        "arguments": parsed_args,
                    })
                })
                .collect();

            Ok(json!({
                "thought": thought,
                "content": content,
                "toolCalls": tool_calls,
                "usage": {
                    "inputTokens": input_tokens,
                    "outputTokens": output_tokens,
                },
                "streamed": !content.is_empty(),
            }))
        })
    }
}

fn normalize_openai_tool_calls(raw: &Value) -> Vec<Value> {
    let Some(items) = raw.as_array() else {
        return Vec::new();
    };
    items
        .iter()
        .enumerate()
        .filter_map(|(idx, item)| {
            let name = item["function"]["name"].as_str()?;
            let args_raw = item["function"]["arguments"].as_str().unwrap_or("{}");
            let arguments: Value =
                serde_json::from_str(args_raw).unwrap_or_else(|_| json!({}));
            Some(json!({
                "id": item["id"].as_str().unwrap_or(&format!("call_{idx}")),
                "name": name,
                "arguments": arguments,
            }))
        })
        .collect()
}

/// 零外部密钥下的本地工作区多步规划器：支持工作区调研、命令审批演示与结构化补充输入演示。
fn run_offline_local_planner(input: &Value) -> Value {
    let messages = input["messages"].as_array().cloned().unwrap_or_default();
    let last_user_prompt = messages
        .iter()
        .rev()
        .find(|m| m["role"] == "user")
        .and_then(|m| m["content"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let last_user_idx = messages
        .iter()
        .rposition(|m| m["role"] == "user")
        .unwrap_or(0);
    let current_turn_msgs = &messages[last_user_idx..];
    let tool_outputs: Vec<&Value> = current_turn_msgs
        .iter()
        .filter(|m| m["role"] == "tool")
        .collect();

    let lower = last_user_prompt.to_lowercase();

    if tool_outputs.is_empty() {
        // 触发结构化补充信息表单演示
        if lower.starts_with("ask:") || lower.starts_with("提问:") {
            return json!({
                "thought": "当前任务需要进一步确认目标环境与执行选项，准备向用户发起结构化补充输入表单。",
                "content": "",
                "toolCalls": [
                    {
                        "id": "offline-ask-1",
                        "name": "ask_user",
                        "arguments": {
                            "title": "确认任务目标参数",
                            "description": "请补充运行环境与检查策略，以便继续分析工作区。",
                            "fields": [
                                {
                                    "name": "environment",
                                    "title": "目标环境",
                                    "fieldType": "select",
                                    "required": true,
                                    "options": ["本地开发环境", "预发布环境", "生产构建校验"]
                                },
                                {
                                    "name": "notes",
                                    "title": "补充需求说明",
                                    "fieldType": "text",
                                    "required": false
                                }
                            ]
                        }
                    }
                ],
                "usage": { "inputTokens": 90, "outputTokens": 48 }
            });
        }

        if let Some(cmd) = extract_explicit_command(&last_user_prompt) {
            return json!({
                "thought": format!("检测到用户请求在工作区运行终端命令 `{cmd}`，准备先发起审批并执行命令。"),
                "content": "",
                "toolCalls": [
                    {
                        "id": "offline-cmd-1",
                        "name": "shell_exec",
                        "arguments": { "command": cmd }
                    }
                ],
                "usage": { "inputTokens": 96, "outputTokens": 42 }
            });
        }

        let mut calls = vec![
            json!({
                "id": "offline-tree-1",
                "name": "fs_tree",
                "arguments": { "path": "." }
            }),
            json!({
                "id": "offline-git-1",
                "name": "git_status",
                "arguments": {}
            }),
        ];

        if lower.contains("search") || lower.contains("搜索") || lower.contains("查找") {
            let keyword = last_user_prompt
                .split_whitespace()
                .last()
                .unwrap_or("VibeOne");
            calls.push(json!({
                "id": "offline-search-1",
                "name": "fs_search",
                "arguments": { "query": keyword }
            }));
        }

        return json!({
            "thought": "当前处于本地演示模型模式（未配置外部 API Key）。先扫描工作区目录结构并检查 Git 状态，再结合真实文件内容给出答复。",
            "content": "",
            "toolCalls": calls,
            "usage": { "inputTokens": 120, "outputTokens": 68 }
        });
    }

    let has_fs_read = current_turn_msgs
        .iter()
        .any(|m| m["role"] == "tool" && m["name"] == "fs_read");
    let has_shell_exec = current_turn_msgs
        .iter()
        .any(|m| m["role"] == "tool" && m["name"] == "shell_exec");
    let has_ask_user = current_turn_msgs
        .iter()
        .any(|m| m["role"] == "tool" && m["name"] == "ask_user");

    if !has_fs_read && !has_shell_exec && !has_ask_user {
        if let Some(tree_msg) = current_turn_msgs
            .iter()
            .find(|m| m["role"] == "tool" && m["name"] == "fs_tree")
            && let Ok(parsed) = serde_json::from_str::<Value>(
                tree_msg["content"].as_str().unwrap_or("{}"),
            )
        {
            let mut read_calls = Vec::new();
            if let Some(entries) = parsed["entries"].as_array() {
                for candidate in ["Cargo.toml", "package.json", "README.md"] {
                    if entries.iter().any(|e| e["path"] == candidate) {
                        read_calls.push(json!({
                            "id": format!("offline-read-{}", read_calls.len() + 1),
                            "name": "fs_read",
                            "arguments": { "path": candidate, "startLine": 1, "endLine": 40 }
                        }));
                    }
                    if read_calls.len() >= 2 {
                        break;
                    }
                }
                if read_calls.is_empty()
                    && let Some(first_file) = entries.iter().find(|e| e["isDir"] == false)
                    && let Some(path) = first_file["path"].as_str()
                {
                    read_calls.push(json!({
                        "id": "offline-read-1",
                        "name": "fs_read",
                        "arguments": { "path": path, "startLine": 1, "endLine": 40 }
                    }));
                }
            }
            if !read_calls.is_empty() {
                return json!({
                    "thought": "已获取目录树，进一步读取核心项目清单文件以验证工作区结构与技术栈。",
                    "content": "",
                    "toolCalls": read_calls,
                    "usage": { "inputTokens": 240, "outputTokens": 55 }
                });
            }
        }
    }

    let mut summary_parts = Vec::new();
    summary_parts.push(format!(
        "已完成针对任务 **“{}”** 的本地工作区多步检查（当前使用内置本地演示规划器；在“设置 -> Agent”配置档案填入 OpenAI / DeepSeek API Key 或连接本地 Ollama 即可切换真实大模型）。",
        last_user_prompt
    ));

    for msg in tool_outputs {
        let name = msg["name"].as_str().unwrap_or("tool");
        let raw = msg["content"].as_str().unwrap_or("");
        let parsed: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
        match name {
            "fs_tree" => {
                let count = parsed["entries"].as_array().map(|a| a.len()).unwrap_or(0);
                let top_items: Vec<&str> = parsed["entries"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| e["path"].as_str())
                    .filter(|p| !p.contains('/'))
                    .take(8)
                    .collect();
                summary_parts.push(format!(
                    "### 目录结构\n- 共扫描到 `{count}` 个条目，顶层项目包含：`{}`",
                    if top_items.is_empty() {
                        "（空目录）".into()
                    } else {
                        top_items.join("`, `")
                    }
                ));
            }
            "git_status" => {
                if parsed["isRepo"] == true {
                    let branch = parsed["branch"].as_str().unwrap_or("unknown");
                    let dirty = parsed["dirty"].as_bool().unwrap_or(false);
                    let change_count = parsed["changes"].as_array().map(|a| a.len()).unwrap_or(0);
                    summary_parts.push(format!(
                        "### Git 状态\n- 当前分支：`{branch}`\n- 工作区状态：{}\n- 变更条目数：`{change_count}`",
                        if dirty { "存在未提交修改" } else { "干净" }
                    ));
                }
            }
            "fs_read" => {
                if let Some(path) = parsed["path"].as_str() {
                    let total = parsed["totalLines"].as_u64().unwrap_or(0);
                    summary_parts.push(format!(
                        "### 已读取文件\n- `{path}`（共 `{total}` 行）"
                    ));
                }
            }
            "ask_user" => {
                if parsed["cancelled"] == true {
                    summary_parts.push("### 补充信息\n- 用户取消了本次表单输入。".into());
                } else {
                    summary_parts.push(format!(
                        "### 已收到补充参数\n```json\n{}\n```",
                        serde_json::to_string_pretty(&parsed["values"]).unwrap_or_default()
                    ));
                }
            }
            "shell_exec" => {
                if let Some(cmd) = parsed["command"].as_str() {
                    let code = parsed["exitCode"].as_i64().unwrap_or(-1);
                    let stdout = parsed["stdout"].as_str().unwrap_or("").trim();
                    let stderr = parsed["stderr"].as_str().unwrap_or("").trim();
                    let output_preview = if !stdout.is_empty() { stdout } else { stderr };
                    summary_parts.push(format!(
                        "### 命令执行结果\n- 命令：`{cmd}`\n- 退出码：`{code}`\n```text\n{}\n```",
                        if output_preview.is_empty() {
                            "（无输出）"
                        } else {
                            output_preview
                        }
                    ));
                } else if !raw.is_empty() {
                    summary_parts.push(format!("### 命令执行状态\n- {raw}"));
                }
            }
            _ => {
                summary_parts.push(format!("### 工具 `{name}`\n- 已返回执行结果"));
            }
        }
    }

    json!({
        "thought": "",
        "content": summary_parts.join("\n\n"),
        "toolCalls": [],
        "usage": { "inputTokens": 380, "outputTokens": 180 }
    })
}

fn extract_explicit_command(prompt: &str) -> Option<String> {
    let trimmed = prompt.trim();
    for prefix in ["run:", "exec:", "cmd:", "/run "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            let cmd = rest.trim();
            if !cmd.is_empty() {
                return Some(cmd.to_string());
            }
        }
    }
    None
}
