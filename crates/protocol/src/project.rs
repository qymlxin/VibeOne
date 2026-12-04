use serde::{Deserialize, Serialize};

/// 多目录工程项目，将若干工作区目录、会话与多 Agent 协作空间组织在一起。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub paths: Vec<String>,
    #[serde(default = "default_project_color")]
    pub color: String,
    pub created_at: i64,
    pub updated_at: i64,
}

fn default_project_color() -> String {
    "#3b82f6".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveProjectRequest {
    pub id: Option<String>,
    pub name: Option<String>,
    pub paths: Option<Vec<String>>,
    pub add_path: Option<String>,
    pub color: Option<String>,
}
