use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 插件运行载体类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginKind {
    /// 编译进内核的纯 Rust 官方默认插件。
    Builtin,
    /// 语言无关的外部 stdio JSON-RPC 2.0 进程插件（Rust / TypeScript / Python 等）。
    StdioRpc,
}

/// 插件声明的能力分类。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginCapability {
    AgentLoop,
    AgentAcp,
    ModelProvider,
    ToolProvider,
    UiPanel,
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
    pub config_schema: Option<Value>,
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
