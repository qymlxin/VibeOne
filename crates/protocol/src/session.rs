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

/// 单个对话轮次，包含用户输入、完整执行轨迹步骤以及最终助手回复。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub session_id: String,
    pub user_message: String,
    pub status: SessionStatus,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub steps: Vec<TrajectoryStep>,
    pub assistant_message: Option<String>,
    pub usage: Option<UsageStats>,
    pub error: Option<String>,
}

/// 会话列表摘要信息。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub workspace_path: String,
    pub loop_plugin: String,
    pub status: SessionStatus,
    pub updated_at: i64,
    pub turn_count: usize,
}

/// 完整会话详情。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionDetail {
    pub id: String,
    pub title: String,
    pub workspace_path: String,
    pub loop_plugin: String,
    pub status: SessionStatus,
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
            loop_plugin: self.loop_plugin.clone(),
            status: self.status,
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
