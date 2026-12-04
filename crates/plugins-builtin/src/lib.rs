//! VibeOne v2 内置纯 Rust 默认插件集合。
//! 包括：AgentLoop (ReAct / ACP)、OpenAI 兼容模型提供者、沙箱化工作区工具与结构化提问工具。

pub mod loop_acp;
pub mod loop_react;
pub mod model_openai;
pub mod tools_workspace;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    future::Future,
    path::PathBuf,
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use vibeone_protocol::{
    AgentProfile, ApprovalDecision, AttachmentMeta, InputFieldSpec, PluginCapability,
    PluginManifest, RiskLevel, RuntimeConfig, TrajectoryStep, Turn, UsageStats,
};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// 工具描述信息，用于向大模型暴露工具定义及向外部插件统一路由。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDescriptor {
    pub plugin_id: String,
    pub name: String,
    pub description: String,
    pub parameters: Value,
}

/// 内置插件调用内核宿主能力的抽象总线，避免插件与内核实现产生循环依赖。
pub trait PluginHostBridge: Send + Sync + 'static {
    fn call_plugin<'a>(
        &'a self,
        plugin_id: &'a str,
        operation: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>>;

    fn list_tools<'a>(&'a self) -> BoxFuture<'a, Vec<ToolDescriptor>>;

    fn call_tool_by_name<'a>(
        &'a self,
        tool_name: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>>;

    fn request_approval<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        title: &'a str,
        description: &'a str,
        command_or_target: &'a str,
        risk_level: RiskLevel,
    ) -> BoxFuture<'a, Result<ApprovalDecision, String>>;

    fn request_input<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        title: &'a str,
        description: &'a str,
        fields: Vec<InputFieldSpec>,
    ) -> BoxFuture<'a, Result<Option<Value>, String>>;

    fn emit_step<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        step: TrajectoryStep,
    ) -> BoxFuture<'a, ()>;

    fn emit_assistant_delta<'a>(
        &'a self,
        session_id: &'a str,
        turn_id: &'a str,
        delta: String,
    ) -> BoxFuture<'a, ()>;
}

/// 单轮次执行上下文，伴随每个插件调用传入。
pub struct PluginContext {
    pub session_id: String,
    pub turn_id: String,
    pub workspace_path: PathBuf,
    pub config: RuntimeConfig,
    pub profile: Option<AgentProfile>,
    pub attachments: Vec<AttachmentMeta>,
    pub history: Vec<Turn>,
    pub cancel: Arc<AtomicBool>,
    pub bridge: Arc<dyn PluginHostBridge>,
}

impl PluginContext {
    /// 判断当前轮次是否已被用户取消。
    pub fn is_cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// 推送或更新执行轨迹步骤。
    pub async fn emit_step(&self, step: TrajectoryStep) {
        self.bridge
            .emit_step(&self.session_id, &self.turn_id, step)
            .await;
    }

    /// 流式追加助手最终回复文本。
    pub async fn emit_assistant_delta(&self, delta: impl Into<String>) {
        self.bridge
            .emit_assistant_delta(&self.session_id, &self.turn_id, delta.into())
            .await;
    }

    /// 发起阻塞式内联审批请求（可由桌面端或 CLI 任意一端实时响应）。
    pub async fn request_approval(
        &self,
        title: &str,
        description: &str,
        command_or_target: &str,
        risk_level: RiskLevel,
    ) -> Result<ApprovalDecision, String> {
        self.bridge
            .request_approval(
                &self.session_id,
                &self.turn_id,
                title,
                description,
                command_or_target,
                risk_level,
            )
            .await
    }

    /// 发起阻塞式结构化补充输入请求（返回 `Some(values)` 或 `None` 表示取消）。
    pub async fn request_input(
        &self,
        title: &str,
        description: &str,
        fields: Vec<InputFieldSpec>,
    ) -> Result<Option<Value>, String> {
        self.bridge
            .request_input(
                &self.session_id,
                &self.turn_id,
                title,
                description,
                fields,
            )
            .await
    }

    /// 调用当前激活的模型插件完成对话补全。
    pub async fn call_model(self: &Arc<Self>, input: Value) -> Result<Value, String> {
        let model_plugin = self
            .profile
            .as_ref()
            .map(|p| p.model_plugin.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.config.active_model_plugin);
        self.bridge
            .call_plugin(model_plugin, "chat", input, Arc::clone(self))
            .await
    }

    /// 获取所有已启用插件提供的可用工具定义。
    pub async fn list_tools(&self) -> Vec<ToolDescriptor> {
        self.bridge.list_tools().await
    }

    /// 按工具名称路由调度内置或外部 stdio 插件工具。
    pub async fn call_tool(self: &Arc<Self>, tool_name: &str, input: Value) -> Result<Value, String> {
        self.bridge
            .call_tool_by_name(tool_name, input, Arc::clone(self))
            .await
    }
}

/// 统一的纯 Rust 内置插件接口。
pub trait BuiltinPlugin: Send + Sync + 'static {
    /// 返回插件元数据清单。
    fn manifest(&self) -> PluginManifest;

    /// 若插件提供工具，返回 OpenAI Tool 格式描述符列表。
    fn tools(&self) -> Vec<ToolDescriptor> {
        Vec::new()
    }

    /// 统一异步调用入口。
    fn invoke<'a>(
        &'a self,
        operation: &'a str,
        input: Value,
        ctx: Arc<PluginContext>,
    ) -> BoxFuture<'a, Result<Value, String>>;
}

/// AgentLoop 插件的标准返回结果结构。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopRunResult {
    pub assistant_message: String,
    pub usage: UsageStats,
}

/// 实例化全部默认内置插件，确保应用开箱可用且零外部运行时依赖。
pub fn default_builtin_plugins() -> Vec<Arc<dyn BuiltinPlugin>> {
    vec![
        Arc::new(loop_react::ReactLoopPlugin),
        Arc::new(loop_acp::AcpLoopPlugin),
        Arc::new(model_openai::OpenAiModelPlugin::new()),
        Arc::new(tools_workspace::WorkspaceToolsPlugin),
    ]
}

/// 辅助检查插件是否声明指定能力。
pub fn has_capability(manifest: &PluginManifest, cap: PluginCapability) -> bool {
    manifest.capabilities.contains(&cap)
}
