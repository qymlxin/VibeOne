use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 插件运行载体类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginKind {
    /// 编译进内核的纯 Rust 官方默认插件。
    Builtin,
    /// 语言无关的外部 stdio JSON-RPC 2.0 进程插件或带 UI 面板的扩展包。
    StdioRpc,
}

/// 插件声明的能力分类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginCapability {
    AgentLoop,
    AgentAcp,
    AgentDetector,
    ModelProvider,
    ToolProvider,
    UiPanel,
}

/// 声明式本机 Agent 检测与 ACP 适配规范（定义在插件 `plugin.json` 的 `agentAdapter` 字段）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAdapterSpec {
    pub adapter_id: String,
    pub display_name: String,
    #[serde(default)]
    pub vendor: String,
    #[serde(default)]
    pub brand_icon: String,
    #[serde(default)]
    pub binaries: Vec<String>,
    #[serde(default = "default_version_args")]
    pub version_args: Vec<String>,
    #[serde(default)]
    pub acp_command: String,
    #[serde(default)]
    pub acp_args: Vec<String>,
    #[serde(default)]
    pub auth_files: Vec<String>,
    #[serde(default)]
    pub auth_env_vars: Vec<String>,
    #[serde(default)]
    pub skills_paths: Vec<String>,
    #[serde(default)]
    pub default_models: Vec<String>,
    #[serde(default)]
    pub install_hint: String,
}

fn default_version_args() -> Vec<String> {
    vec!["--version".to_string()]
}

/// 单个 Agent 检测适配器插件对本机环境的实时扫描结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedAgentInfo {
    pub plugin_id: String,
    pub plugin_name: String,
    pub source: String,
    pub adapter_id: String,
    pub display_name: String,
    pub vendor: String,
    pub brand_icon: String,
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    /// `authenticated` | `needs_login` | `not_installed`
    pub auth_status: String,
    pub auth_detail: Option<String>,
    pub acp_command: String,
    pub acp_args: Vec<String>,
    pub models: Vec<String>,
    pub skills_count: usize,
    pub install_hint: String,
    pub enabled: bool,
}

/// 官方插件目录中可一键安装的 Agent 检测适配器条目。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentAdapterCatalogItem {
    pub plugin_id: String,
    pub subdir: String,
    pub name: String,
    pub description: String,
    pub repo_url: String,
    pub installed: bool,
    pub adapter: AgentAdapterSpec,
}

/// 插件提供的 UI 面板声明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPanelDecl {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
}

/// 插件描述清单（对应外部插件根目录的 `plugin.json` 或内置插件静态清单）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub kind: PluginKind,
    pub capabilities: Vec<PluginCapability>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub entry: Option<String>,
    #[serde(default)]
    pub app_entry: Option<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default)]
    pub panels: Vec<PluginPanelDecl>,
    #[serde(default)]
    pub config_schema: Option<Value>,
    #[serde(default)]
    pub agent_adapter: Option<AgentAdapterSpec>,
}

fn default_true() -> bool {
    true
}

/// 供桌面端与 CLI 展示的插件运行状态信息。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub manifest: PluginManifest,
    pub source: String,
    pub status: String,
    pub error: Option<String>,
    #[serde(default)]
    pub config_values: Value,
    #[serde(default)]
    pub dir_path: Option<String>,
}

/// 外部插件预检预览结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInspectResult {
    pub path: String,
    pub manifest: PluginManifest,
    pub warnings: Vec<String>,
}

/// 外部 stdio JSON-RPC 2.0 请求载荷。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRpcRequest {
    pub jsonrpc: String,
    pub id: String,
    pub method: String,
    pub params: Value,
}

/// 外部 stdio JSON-RPC 2.0 响应载荷。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRpcResponse {
    pub jsonrpc: String,
    pub id: String,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<PluginRpcError>,
}

/// JSON-RPC 错误体。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRpcError {
    pub code: i64,
    pub message: String,
}
