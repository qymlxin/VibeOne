use crate::{
    config::RuntimeConfig,
    plugin::PluginInfo,
    session::{SessionDetail, SessionSummary, Workspace},
    trajectory::{ApprovalDecision, TrajectoryStep, UsageStats},
};
use serde::{Deserialize, Serialize};

/// 持久化在 `~/.vibeone/daemon.json` 的连接描述符，Desktop 与 CLI 共同据此发现并连接同一个 Daemon。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonConnection {
    pub url: String,
    pub ws_url: String,
    pub token: String,
    pub pid: u32,
    pub version: String,
    pub data_dir: String,
}

/// 带顺序号的 Daemon 实时事件信封。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonEvent {
    pub seq: u64,
    pub timestamp: i64,
    pub payload: DaemonEventKind,
}

/// Daemon 广播的细粒度增量事件。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum DaemonEventKind {
    #[serde(rename_all = "camelCase")]
    WorkspaceAdded { workspace: Workspace },
    #[serde(rename_all = "camelCase")]
    SessionCreated { session: SessionSummary },
    #[serde(rename_all = "camelCase")]
    SessionUpdated { session: SessionDetail },
    #[serde(rename_all = "camelCase")]
    SessionDeleted { session_id: String },
    #[serde(rename_all = "camelCase")]
    TurnStarted {
        session_id: String,
        turn_id: String,
        user_message: String,
        started_at: i64,
    },
    #[serde(rename_all = "camelCase")]
    StepUpserted {
        session_id: String,
        turn_id: String,
        step: TrajectoryStep,
    },
    #[serde(rename_all = "camelCase")]
    AssistantDelta {
        session_id: String,
        turn_id: String,
        delta: String,
    },
    #[serde(rename_all = "camelCase")]
    TurnCompleted {
        session_id: String,
        turn_id: String,
        status: crate::session::SessionStatus,
        assistant_message: Option<String>,
        usage: Option<UsageStats>,
        error: Option<String>,
        ended_at: i64,
    },
    #[serde(rename_all = "camelCase")]
    ApprovalRequested {
        session_id: String,
        turn_id: String,
        approval: TrajectoryStep,
    },
    #[serde(rename_all = "camelCase")]
    ApprovalResolved {
        session_id: String,
        turn_id: String,
        approval_id: String,
        decision: ApprovalDecision,
    },
    #[serde(rename_all = "camelCase")]
    PluginChanged { plugin: PluginInfo },
    #[serde(rename_all = "camelCase")]
    ConfigChanged { config: RuntimeConfig },
}

/// 客户端首屏初始化拉取的全量状态快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub version: String,
    pub data_dir: String,
    pub workspaces: Vec<Workspace>,
    pub sessions: Vec<SessionSummary>,
    pub plugins: Vec<PluginInfo>,
    pub config: RuntimeConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspaceRequest {
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionRequest {
    pub workspace_path: String,
    pub title: Option<String>,
    pub loop_plugin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveApprovalRequest {
    pub decision: ApprovalDecision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TogglePluginRequest {
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPluginRequest {
    pub path: String,
}
