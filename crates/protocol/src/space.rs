use serde::{Deserialize, Serialize};

/// 项目空间内的专属 Agent 角色定义（具备预设角色与提示词，可加入 Agent Team）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceAgent {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub role: String,
    #[serde(default = "default_color")]
    pub avatar_color: String,
    #[serde(default = "default_shape")]
    pub avatar_shape: String,
    pub profile_id: String,
    /// 该 Agent 指定的默认模型（可选，未设置时继承所属 Profile 默认模型）
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub session_id: Option<String>,
    /// 是否为 Agent Team 默认总控 Master 指挥官（系统保护，不可删除）
    #[serde(default)]
    pub is_master: bool,
    /// 若为 Master 指挥官，记录其绑定的 Agent Team ID
    #[serde(default)]
    pub team_id: Option<String>,
}

fn default_color() -> String {
    "#2563eb".into()
}

fn default_shape() -> String {
    "hex".into()
}

/// 多 Agent 群聊消息。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupMessage {
    pub id: String,
    pub sender_kind: String, // "user" | "agent" | "system"
    pub sender_id: String,
    pub sender_name: String,
    pub avatar_color: String,
    pub content: String,
    pub timestamp: i64,
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub turn_id: Option<String>,
}

/// 项目空间内的 Agent Team（默认配备不可删除的 Master 指挥官会话与成员 Agent）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceGroup {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub member_agent_ids: Vec<String>,
    /// 该 Agent Team 的默认 Master 指挥官 Agent ID（不可删除、不可移出）
    #[serde(default)]
    pub master_agent_id: Option<String>,
    /// 该 Agent Team 的默认 Master 指挥官会话 ID（不可删除）
    #[serde(default)]
    pub master_session_id: Option<String>,
    #[serde(default)]
    pub messages: Vec<GroupMessage>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSpaceAgentRequest {
    pub id: Option<String>,
    pub project_id: String,
    pub name: String,
    pub role: String,
    pub avatar_color: Option<String>,
    pub avatar_shape: Option<String>,
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub system_prompt: Option<String>,
    /// 若指定则创建/保存后自动加入该 Agent Team 的专属成员列表
    #[serde(default)]
    pub join_team_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSpaceGroupRequest {
    pub project_id: String,
    pub name: String,
    pub member_agent_ids: Vec<String>,
    /// 为默认创建的 Master 指挥官指定引擎档案（可选）
    #[serde(default)]
    pub profile_id: Option<String>,
    /// 为默认创建的 Master 指挥官指定默认模型（可选）
    #[serde(default)]
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyPresetRequest {
    pub project_id: String,
    pub preset_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendGroupMessageRequest {
    pub content: String,
}

/// 将普通单聊（闲聊）设置预设后升级为具备独立身份的 Agent（保留全部历史对话，可加入 Agent Team）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromoteSessionToAgentRequest {
    pub project_id: Option<String>,
    pub name: String,
    pub role: String,
    pub avatar_color: Option<String>,
    pub avatar_shape: Option<String>,
    pub profile_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    pub system_prompt: Option<String>,
}

/// 更新 Agent Team 的成员列表（后端强制保留 Master 指挥官且仅允许加入已注册 Agent）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTeamMembersRequest {
    pub member_agent_ids: Vec<String>,
}
