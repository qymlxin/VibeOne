use serde::{Deserialize, Serialize};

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
    pub theme: String,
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
            theme: "dark".into(),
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
    pub theme: Option<String>,
}
