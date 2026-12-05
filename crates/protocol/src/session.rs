use crate::trajectory::{TrajectoryStep, UsageStats};
use serde::{Deserialize, Serialize};

/// 会话运行状态。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionStatus {
    Idle,
    Running,
    WaitingApproval,
    Error,
    Cancelled,
}

/// 工作区元数据。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub path: String,
    pub name: String,
    pub added_at: i64,
}

/// 会话附件元数据。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentMeta {
    pub id: String,
    pub name: String,
    pub mime_type: String,
    pub size: u64,
    pub kind: String, // "image" | "text" | "resource"
    #[serde(default)]
    pub preview_text: Option<String>,
}

/// 排队等待发送的消息条目。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuedMessage {
    pub id: String,
    pub content: String,
    #[serde(default)]
    pub attachments: Vec<AttachmentMeta>,
    pub created_at: i64,
}

/// 用户采集保存的代码/文本产物快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRecord {
    pub id: String,
    pub session_id: String,
    #[serde(default)]
    pub turn_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default = "default_lang")]
    pub language: String,
    pub content: String,
    pub created_at: i64,
}

fn default_lang() -> String {
    "text".into()
}

/// 单个对话轮次，包含用户输入、附件、完整执行轨迹步骤、最终助手回复以及本轮工作区变更快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub session_id: String,
    pub user_message: String,
    #[serde(default)]
    pub attachments: Vec<AttachmentMeta>,
    pub status: SessionStatus,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub steps: Vec<TrajectoryStep>,
    pub assistant_message: Option<String>,
    pub usage: Option<UsageStats>,
    pub error: Option<String>,
    #[serde(default)]
    pub changed_files: Vec<WorkspaceGitDiffEntry>,
}

/// 会话列表摘要信息。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub workspace_path: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub profile_id: Option<String>,
    /// 该会话指定的默认模型（可选，未设置时继承所属 Profile / 全局默认模型）
    #[serde(default)]
    pub model: Option<String>,
    pub loop_plugin: String,
    pub status: SessionStatus,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default = "default_avatar_color")]
    pub avatar_color: String,
    #[serde(default = "default_avatar_shape")]
    pub avatar_shape: String,
    #[serde(default)]
    pub queue_count: usize,
    pub updated_at: i64,
    pub turn_count: usize,
}

fn default_avatar_color() -> String {
    "#2563eb".into()
}

fn default_avatar_shape() -> String {
    "circle".into()
}

/// 完整会话详情。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDetail {
    pub id: String,
    pub title: String,
    pub workspace_path: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub profile_id: Option<String>,
    /// 该会话指定的默认模型（可选，未设置时继承所属 Profile / 全局默认模型）
    #[serde(default)]
    pub model: Option<String>,
    pub loop_plugin: String,
    pub status: SessionStatus,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default = "default_avatar_color")]
    pub avatar_color: String,
    #[serde(default = "default_avatar_shape")]
    pub avatar_shape: String,
    #[serde(default)]
    pub queued_messages: Vec<QueuedMessage>,
    #[serde(default)]
    pub queue_paused: bool,
    #[serde(default)]
    pub artifacts: Vec<ArtifactRecord>,
    pub created_at: i64,
    pub updated_at: i64,
    pub turns: Vec<Turn>,
}

impl SessionDetail {
    /// 从详情投影出轻量摘要对象。
    pub fn summary(&self) -> SessionSummary {
        SessionSummary {
            id: self.id.clone(),
            title: self.title.clone(),
            workspace_path: self.workspace_path.clone(),
            project_id: self.project_id.clone(),
            profile_id: self.profile_id.clone(),
            model: self.model.clone(),
            loop_plugin: self.loop_plugin.clone(),
            status: self.status,
            pinned: self.pinned,
            archived: self.archived,
            avatar_color: self.avatar_color.clone(),
            avatar_shape: self.avatar_shape.clone(),
            queue_count: self.queued_messages.len(),
            updated_at: self.updated_at,
            turn_count: self.turns.len(),
        }
    }
}

/// 工作区文件树节点。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceTreeEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
}

/// 工作区单个 Git 变更条目。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGitDiffEntry {
    pub path: String,
    pub status: String,
    pub additions: u32,
    pub deletions: u32,
    pub diff: String,
}

/// 工作区 Git 状态摘要。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGitSummary {
    pub is_repo: bool,
    pub branch: String,
    pub dirty: bool,
    pub changes: Vec<WorkspaceGitDiffEntry>,
}

/// 从本地 `.agents/skills` 扫描出的可调用技能摘要。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub source: String, // "workspace" | "codex" | "claude" | "global"
}

/// 本机 Codex / Claude / 平台实时检测到的 MCP 服务元数据。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub id: String,
    pub name: String,
    pub source: String, // "codex" | "claude" | "antigravity"
    #[serde(default)]
    pub transport: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub enabled: bool,
}

/// 工作区与本机 Coding 引擎实时能力汇总（供前端 `/` 卡片式悬浮抽屉直接展示）。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCapabilities {
    #[serde(default)]
    pub skills: Vec<SkillInfo>,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerInfo>,
    #[serde(default)]
    pub engine_tools: Vec<String>,
}
