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
            let mut body = json!({
                "model": model_name,
                "messages": input["messages"],
                "temperature": 0.2,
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

            let resp = req
                .send()
                .await
                .map_err(|e| format!("请求模型接口失败 ({endpoint}): {e}"))?;
            let status = resp.status();
            let payload: Value = resp
                .json()
                .await
                .map_err(|e| format!("解析模型响应失败: {e}"))?;
            if !status.is_success() {
                let err_msg = payload["error"]["message"]
                    .as_str()
                    .unwrap_or("模型服务返回异常状态");
                return Err(format!("模型服务错误 ({status}): {err_msg}"));
            }

            let choice = payload["choices"]
                .as_array()
                .and_then(|arr| arr.first())
                .ok_or_else(|| "模型未返回有效 choice".to_string())?;
            let msg = &choice["message"];
            let content = msg["content"].as_str().unwrap_or("").to_string();
            let tool_calls = normalize_openai_tool_calls(&msg["tool_calls"]);
            let usage = json!({
                "inputTokens": payload["usage"]["prompt_tokens"].as_u64().unwrap_or(0),
                "outputTokens": payload["usage"]["completion_tokens"].as_u64().unwrap_or(0),
            });

            Ok(json!({
                "thought": "",
                "content": content,
                "toolCalls": tool_calls,
                "usage": usage,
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
