use serde::{Deserialize, Serialize};

/// 项目空间内的专属 Agent 角色定义。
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
    #[serde(default)]
    pub system_prompt: String,
    #[serde(default)]
    pub session_id: Option<String>,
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

/// 项目空间内的多 Agent 协作群组。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceGroup {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub member_agent_ids: Vec<String>,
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
    pub system_prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSpaceGroupRequest {
    pub project_id: String,
    pub name: String,
    pub member_agent_ids: Vec<String>,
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
