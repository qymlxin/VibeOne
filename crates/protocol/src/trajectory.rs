use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 执行步骤状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    Running,
    Completed,
    Failed,
    WaitingApproval,
    Cancelled,
}

/// 工具调用分类，用于执行轨迹卡片分类展示与同类合并。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolCategory {
    Read,
    Search,
    Command,
    Edit,
    Mcp,
    Generic,
}

/// 审批风险等级。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    Low,
    Medium,
    High,
}

/// 审批状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalStatus {
    Pending,
    ApprovedOnce,
    ApprovedAlways,
    Denied,
    Cancelled,
}

/// 用户做出的审批决策。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    ApproveOnce,
    ApproveAlways,
    Deny,
}

/// 结构化补充输入表单字段描述。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputFieldSpec {
    pub name: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_field_type")]
    pub field_type: String, // "text" | "textarea" | "select" | "boolean" | "secret"
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub secret: bool,
}

fn default_field_type() -> String {
    "text".into()
}

/// ACP 标准化计划步骤单条记录（兼容 Codex `plan_update` 与 Claude Code `plan`）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanItem {
    pub content: String,
    #[serde(default = "default_plan_status")]
    pub status: String, // "pending" | "in_progress" | "completed"
    #[serde(default)]
    pub priority: Option<String>,
}

fn default_plan_status() -> String {
    "pending".into()
}

/// Codex / Claude Code / Antigravity 风格的统一执行轨迹步骤。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TrajectoryStep {
    /// 思考链节点（支持流式追加与完成后折叠）。
    #[serde(rename_all = "camelCase")]
    Reasoning {
        id: String,
        title: String,
        content: String,
        duration_ms: u64,
        finished: bool,
    },
    /// 穿插在执行流中的助手自然语言消息（支持中间播报与最终回复按真实时间顺序交错渲染）。
    #[serde(rename_all = "camelCase")]
    AssistantMessage {
        id: String,
        content: String,
        finished: bool,
    },
    /// 工具调用节点（读文件、搜索、终端命令、编辑、MCP 或外部插件工具）。
    #[serde(rename_all = "camelCase")]
    ToolCall {
        id: String,
        tool_name: String,
        category: ToolCategory,
        summary: String,
        input: Value,
        output: Option<String>,
        exit_code: Option<i32>,
        duration_ms: u64,
        status: StepStatus,
    },
    /// 文件变更 Diff 节点。
    #[serde(rename_all = "camelCase")]
    FileDiff {
        id: String,
        path: String,
        additions: u32,
        deletions: u32,
        diff: String,
        status: StepStatus,
    },
    /// 阻塞等待审批的内联门控节点。
    #[serde(rename_all = "camelCase")]
    Approval {
        id: String,
        title: String,
        description: String,
        command_or_target: String,
        risk_level: RiskLevel,
        status: ApprovalStatus,
        decision: Option<ApprovalDecision>,
    },
    /// 阻塞等待用户填写结构化补充信息表单的节点。
    #[serde(rename_all = "camelCase")]
    InputRequest {
        id: String,
        title: String,
        description: String,
        fields: Vec<InputFieldSpec>,
        status: String, // "pending" | "submitted" | "cancelled"
        values: Option<Value>,
    },
    /// ACP 标准化实时计划步骤卡片（支持结构化 Checklist 与 Markdown 方案文档）。
    #[serde(rename_all = "camelCase")]
    Plan {
        id: String,
        #[serde(default)]
        plan_id: String,
        #[serde(default)]
        items: Vec<PlanItem>,
        #[serde(default)]
        markdown: Option<String>,
    },
    /// 系统提示或警告节点。
    #[serde(rename_all = "camelCase")]
    Notice {
        id: String,
        level: String,
        message: String,
    },
}

impl TrajectoryStep {
    /// 返回步骤唯一标识，用于增量事件原地更新（upsert）。
    pub fn id(&self) -> &str {
        match self {
            Self::Reasoning { id, .. }
            | Self::AssistantMessage { id, .. }
            | Self::ToolCall { id, .. }
            | Self::FileDiff { id, .. }
            | Self::Approval { id, .. }
            | Self::InputRequest { id, .. }
            | Self::Plan { id, .. }
            | Self::Notice { id, .. } => id,
        }
    }
}

/// 单轮次执行用量与耗时统计。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageStats {
    pub duration_ms: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub tool_calls: u32,
}
