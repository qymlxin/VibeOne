use crate::{
    config::{AgentProfile, RuntimeConfig},
    plugin::PluginInfo,
    project::Project,
    session::{AttachmentMeta, SessionDetail, SessionSummary, Workspace},
    space::{GroupMessage, SpaceAgent, SpaceGroup},
    trajectory::{ApprovalDecision, TrajectoryStep, UsageStats},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;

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

/// 局域网远程访问配置。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteConfig {
    pub enabled: bool,
    pub host: String,
    pub port: u16,
}

impl Default for RemoteConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            host: String::new(),
            port: 0,
        }
    }
}

/// 已配对或待批准的远程移动设备记录。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    pub id: String,
    pub name: String,
    pub role: String, // "operator" | "viewer"
    pub status: String, // "pending" | "approved" | "revoked"
    #[serde(default)]
    pub token: String,
    pub created_at: i64,
    pub last_seen_at: i64,
}

/// 局域网远程连接状态快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub config: RemoteConfig,
    pub listen_url: Option<String>,
    pub lan_ips: Vec<String>,
    pub qr_svg: Option<String>,
    pub pairing_code: Option<String>,
    pub pairing_expires_at: Option<i64>,
    pub devices: Vec<PairedDevice>,
}

/// 系统诊断与事件快照报告。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsReport {
    pub version: String,
    pub pid: u32,
    pub data_dir: String,
    pub db_size_bytes: u64,
    pub workspace_count: usize,
    pub project_count: usize,
    pub session_count: usize,
    pub plugin_count: usize,
    pub recent_events: Vec<DaemonEvent>,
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
    ProjectSaved { project: Project },
    #[serde(rename_all = "camelCase")]
    ProjectDeleted { project_id: String },
    #[serde(rename_all = "camelCase")]
    SpaceUpdated {
        agents: Vec<SpaceAgent>,
        groups: Vec<SpaceGroup>,
    },
    #[serde(rename_all = "camelCase")]
    GroupMessageAdded {
        group_id: String,
        message: GroupMessage,
    },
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
    InputRequested {
        session_id: String,
        turn_id: String,
        input: TrajectoryStep,
    },
    #[serde(rename_all = "camelCase")]
    InputResolved {
        session_id: String,
        turn_id: String,
        input_id: String,
        cancelled: bool,
    },
    #[serde(rename_all = "camelCase")]
    PluginChanged { plugin: PluginInfo },
    #[serde(rename_all = "camelCase")]
    ProfilesUpdated { profiles: Vec<AgentProfile> },
    #[serde(rename_all = "camelCase")]
    ConfigChanged { config: RuntimeConfig },
    #[serde(rename_all = "camelCase")]
    RemoteChanged { remote: RemoteStatus },
}

/// 客户端首屏初始化拉取的全量状态快照。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSnapshot {
    pub version: String,
    pub data_dir: String,
    pub workspaces: Vec<Workspace>,
    pub projects: Vec<Project>,
    pub space_agents: Vec<SpaceAgent>,
    pub space_groups: Vec<SpaceGroup>,
    pub profiles: Vec<AgentProfile>,
    pub sessions: Vec<SessionSummary>,
    pub plugins: Vec<PluginInfo>,
    pub config: RuntimeConfig,
    pub remote: RemoteStatus,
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
    pub project_id: Option<String>,
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub title: Option<String>,
    pub loop_plugin: Option<String>,
    pub avatar_color: Option<String>,
    pub avatar_shape: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetaPatch {
    pub title: Option<String>,
    pub pinned: Option<bool>,
    pub archived: Option<bool>,
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub avatar_color: Option<String>,
    pub avatar_shape: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageRequest {
    pub content: String,
    #[serde(default)]
    pub attachments: Vec<AttachmentMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueActionRequest {
    pub action: String, // "pause" | "resume" | "remove" | "clear"
    pub message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveApprovalRequest {
    pub decision: ApprovalDecision,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveInputRequest {
    pub cancelled: bool,
    pub values: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateArtifactRequest {
    pub turn_id: Option<String>,
    pub title: String,
    pub path: Option<String>,
    pub language: Option<String>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadAttachmentRequest {
    pub name: String,
    pub mime_type: String,
    pub kind: String,
    pub data_base64: String,
    pub preview_text: Option<String>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallGitPluginRequest {
    pub repo_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePluginConfigRequest {
    pub config_values: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimPairingRequest {
    pub code: String,
    pub device_name: String,
}
