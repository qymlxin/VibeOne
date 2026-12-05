use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 可复用的 Agent 运行配置档案（如内置 ReAct、DeepSeek、本地 Ollama、Claude Code ACP、Codex ACP 等）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: String,
    pub name: String,
    pub loop_plugin: String,
    pub model_plugin: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model_name: String,
    #[serde(default)]
    pub acp_command: String,
    #[serde(default)]
    pub acp_args: Vec<String>,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub is_builtin: bool,
    /// 从本机 CLI/服务端实时同步到的可用模型列表（运行时动态补充，不强行覆盖用户配置）。
    #[serde(default)]
    pub available_models: Vec<String>,
}

/// Provider 连通性与可用模型探测请求。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeRequest {
    pub loop_plugin: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model_name: String,
    #[serde(default)]
    pub acp_command: String,
    #[serde(default)]
    pub acp_args: Vec<String>,
}

/// Provider 连通性探测结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub summary: String,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub raw: Option<Value>,
}

/// VibeOne 全局运行时配置（由内核持久化到 SQLite）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeConfig {
    pub active_loop_plugin: String,
    pub active_model_plugin: String,
    pub model_base_url: String,
    pub model_api_key: String,
    pub model_name: String,
    pub acp_command: String,
    pub acp_args: Vec<String>,
    pub auto_approve_read: bool,
    #[serde(default = "default_approval_policy")]
    pub approval_policy: String,
    pub theme: String,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    #[serde(default)]
    pub notifications_enabled: bool,
    #[serde(default = "default_profile_id")]
    pub default_profile_id: String,
    #[serde(default)]
    pub onboarding_completed: bool,
}

fn default_accent_color() -> String {
    "#2563eb".into()
}

fn default_profile_id() -> String {
    "builtin-react".into()
}

fn default_approval_policy() -> String {
    "auto_approve".into()
}

impl Default for RuntimeConfig {
    fn default() -> Self {
        Self {
            active_loop_plugin: "builtin.loop.react".into(),
            active_model_plugin: "builtin.model.openai".into(),
            model_base_url: "https://api.openai.com/v1".into(),
            model_api_key: String::new(),
            model_name: "gpt-4o-mini".into(),
            acp_command: String::new(),
            acp_args: Vec::new(),
            auto_approve_read: true,
            approval_policy: default_approval_policy(),
            theme: "dark".into(),
            accent_color: default_accent_color(),
            notifications_enabled: false,
            default_profile_id: default_profile_id(),
            onboarding_completed: false,
        }
    }
}

/// 部分更新配置请求。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeConfigPatch {
    pub active_loop_plugin: Option<String>,
    pub active_model_plugin: Option<String>,
    pub model_base_url: Option<String>,
    pub model_api_key: Option<String>,
    pub model_name: Option<String>,
    pub acp_command: Option<String>,
    pub acp_args: Option<Vec<String>>,
    pub auto_approve_read: Option<bool>,
    pub approval_policy: Option<String>,
    pub theme: Option<String>,
    pub accent_color: Option<String>,
    pub notifications_enabled: Option<bool>,
    pub default_profile_id: Option<String>,
    pub onboarding_completed: Option<bool>,
}
