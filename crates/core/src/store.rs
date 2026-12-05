//! v2 轻量 SQLite 持久化层。
//! 管理工作区、工程项目、空间 Agent 与群组、配置档案、插件覆盖状态、远程设备、会话快照与事件日志。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{
    Row, SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};
use std::{
    collections::HashMap,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use vibeone_protocol::{
    AgentProfile, DaemonEvent, PairedDevice, Project, RemoteConfig, RuntimeConfig, SessionDetail,
    SessionStatus, SpaceAgent, SpaceGroup, Workspace,
};

#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("数据库操作失败: {0}")]
    Sqlx(#[from] sqlx::Error),
    #[error("数据序列化失败: {0}")]
    Json(#[from] serde_json::Error),
    #[error("本地数据目录不可用: {0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, StoreError>;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginPersistState {
    #[serde(default)]
    pub enabled_overrides: HashMap<String, bool>,
    #[serde(default)]
    pub installed_paths: Vec<String>,
    #[serde(default)]
    pub config_values: HashMap<String, Value>,
}

#[derive(Clone)]
pub struct V2Store {
    pool: SqlitePool,
    db_path: std::path::PathBuf,
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn default_builtin_profiles() -> Vec<AgentProfile> {
    vec![
        AgentProfile {
            id: "builtin-react".into(),
            name: "ReAct 内置引擎".into(),
            loop_plugin: "builtin.loop.react".into(),
            model_plugin: "builtin.model.openai".into(),
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model_name: "gpt-4o-mini".into(),
            acp_command: String::new(),
            acp_args: Vec::new(),
            system_prompt: String::new(),
            is_builtin: true,
            available_models: Vec::new(),
        },
        AgentProfile {
            id: "builtin-claude-acp".into(),
            name: "Claude Code (ACP)".into(),
            loop_plugin: "builtin.loop.acp".into(),
            model_plugin: "builtin.model.openai".into(),
            base_url: String::new(),
            api_key: String::new(),
            model_name: String::new(),
            acp_command: "claude-agent-acp".into(),
            acp_args: Vec::new(),
            system_prompt: String::new(),
            is_builtin: true,
            available_models: Vec::new(),
        },
        AgentProfile {
            id: "builtin-codex-acp".into(),
            name: "Codex (ACP)".into(),
            loop_plugin: "builtin.loop.acp".into(),
            model_plugin: "builtin.model.openai".into(),
            base_url: String::new(),
            api_key: String::new(),
            model_name: String::new(),
            acp_command: "codex-acp".into(),
            acp_args: Vec::new(),
            system_prompt: String::new(),
            is_builtin: true,
            available_models: Vec::new(),
        },
    ]
}

impl V2Store {
    /// 打开或初始化 `<data_dir>/vibeone_v2.sqlite3`。
    pub async fn open(data_dir: &Path) -> Result<Self> {
        std::fs::create_dir_all(data_dir)?;
        let db_path = data_dir.join("vibeone_v2.sqlite3");
        let options = SqliteConnectOptions::new()
            .filename(&db_path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .busy_timeout(Duration::from_secs(5));

        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(options)
            .await?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&db_path, std::fs::Permissions::from_mode(0o600));
        }

        let store = Self { pool, db_path };
        store.init_schema().await?;
        Ok(store)
    }

    pub fn db_size_bytes(&self) -> u64 {
        std::fs::metadata(&self.db_path)
            .map(|m| m.len())
            .unwrap_or(0)
    }

    async fn init_schema(&self) -> Result<()> {
        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS workspaces (
                id TEXT PRIMARY KEY,
                path TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                added_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                workspace_path TEXT NOT NULL,
                title TEXT NOT NULL,
                status TEXT NOT NULL,
                updated_at INTEGER NOT NULL,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS events (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp INTEGER NOT NULL,
                session_id TEXT,
                payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS kv_state (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            "#,
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn load_kv<T: serde::de::DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        let row = sqlx::query("SELECT value FROM kv_state WHERE key=?")
            .bind(key)
            .fetch_optional(&self.pool)
            .await?;
        match row {
            Some(r) => {
                let raw: String = r.try_get("value")?;
                Ok(serde_json::from_str(&raw).ok())
            }
            None => Ok(None),
        }
    }

    async fn save_kv<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
        let raw = serde_json::to_string(value)?;
        sqlx::query(
            "INSERT INTO kv_state(key, value) VALUES(?, ?)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .bind(key)
        .bind(raw)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        let rows =
            sqlx::query("SELECT id, path, name, added_at FROM workspaces ORDER BY added_at ASC")
                .fetch_all(&self.pool)
                .await?;
        rows.into_iter()
            .map(|r| {
                Ok(Workspace {
                    id: r.try_get("id")?,
                    path: r.try_get("path")?,
                    name: r.try_get("name")?,
                    added_at: r.try_get("added_at")?,
                })
            })
            .collect()
    }

    pub async fn upsert_workspace(&self, ws: &Workspace) -> Result<()> {
        sqlx::query(
            "INSERT INTO workspaces(id, path, name, added_at) VALUES(?,?,?,?)
             ON CONFLICT(path) DO UPDATE SET name=excluded.name",
        )
        .bind(&ws.id)
        .bind(&ws.path)
        .bind(&ws.name)
        .bind(ws.added_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn list_sessions(&self) -> Result<Vec<SessionDetail>> {
        let rows = sqlx::query("SELECT payload FROM sessions ORDER BY updated_at DESC")
            .fetch_all(&self.pool)
            .await?;
        let mut sessions = Vec::with_capacity(rows.len());
        for row in rows {
            let raw: String = row.try_get("payload")?;
            if let Ok(detail) = serde_json::from_str::<SessionDetail>(&raw) {
                sessions.push(detail);
            }
        }
        Ok(sessions)
    }

    pub async fn save_session(&self, session: &SessionDetail) -> Result<()> {
        let payload = serde_json::to_string(session)?;
        let status = serde_json::to_string(&session.status)?;
        sqlx::query(
            "INSERT INTO sessions(id, workspace_path, title, status, updated_at, payload)
             VALUES(?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET
               title=excluded.title,
               status=excluded.status,
               updated_at=excluded.updated_at,
               payload=excluded.payload",
        )
        .bind(&session.id)
        .bind(&session.workspace_path)
        .bind(&session.title)
        .bind(status.trim_matches('"'))
        .bind(session.updated_at)
        .bind(payload)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn delete_session(&self, session_id: &str) -> Result<bool> {
        let res = sqlx::query("DELETE FROM sessions WHERE id=?")
            .bind(session_id)
            .execute(&self.pool)
            .await?;
        Ok(res.rows_affected() > 0)
    }

    pub async fn append_event(&self, session_id: Option<&str>, event: &DaemonEvent) -> Result<()> {
        let payload = serde_json::to_string(event)?;
        sqlx::query("INSERT INTO events(timestamp, session_id, payload) VALUES(?,?,?)")
            .bind(event.timestamp)
            .bind(session_id)
            .bind(payload)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn recent_events(&self, limit: i64) -> Result<Vec<DaemonEvent>> {
        let rows = sqlx::query("SELECT payload FROM events ORDER BY seq DESC LIMIT ?")
            .bind(limit.max(1))
            .fetch_all(&self.pool)
            .await?;
        let mut out = Vec::new();
        for row in rows {
            let raw: String = row.try_get("payload")?;
            if let Ok(evt) = serde_json::from_str::<DaemonEvent>(&raw) {
                out.push(evt);
            }
        }
        out.reverse();
        Ok(out)
    }

    pub async fn load_config(&self) -> Result<RuntimeConfig> {
        Ok(self.load_kv("runtime_config").await?.unwrap_or_default())
    }

    pub async fn save_config(&self, config: &RuntimeConfig) -> Result<()> {
        self.save_kv("runtime_config", config).await
    }

    pub async fn load_plugin_state(&self) -> Result<PluginPersistState> {
        Ok(self.load_kv("plugin_state").await?.unwrap_or_default())
    }

    pub async fn save_plugin_state(&self, state: &PluginPersistState) -> Result<()> {
        self.save_kv("plugin_state", state).await
    }

    pub async fn load_projects(&self) -> Result<Vec<Project>> {
        Ok(self.load_kv("projects").await?.unwrap_or_default())
    }

    pub async fn save_projects(&self, projects: &[Project]) -> Result<()> {
        self.save_kv("projects", &projects).await
    }

    pub async fn load_space_agents(&self) -> Result<Vec<SpaceAgent>> {
        Ok(self.load_kv("space_agents").await?.unwrap_or_default())
    }

    pub async fn save_space_agents(&self, agents: &[SpaceAgent]) -> Result<()> {
        self.save_kv("space_agents", &agents).await
    }

    pub async fn load_space_groups(&self) -> Result<Vec<SpaceGroup>> {
        Ok(self.load_kv("space_groups").await?.unwrap_or_default())
    }

    pub async fn save_space_groups(&self, groups: &[SpaceGroup]) -> Result<()> {
        self.save_kv("space_groups", &groups).await
    }

    pub async fn load_profiles(&self) -> Result<Vec<AgentProfile>> {
        let mut loaded: Vec<AgentProfile> = self.load_kv("profiles").await?.unwrap_or_default();
        if loaded.is_empty() {
            loaded = default_builtin_profiles();
            self.save_kv("profiles", &loaded).await?;
        }
        Ok(loaded)
    }

    pub async fn save_profiles(&self, profiles: &[AgentProfile]) -> Result<()> {
        self.save_kv("profiles", &profiles).await
    }

    pub async fn load_remote_config(&self) -> Result<RemoteConfig> {
        Ok(self.load_kv("remote_config").await?.unwrap_or_default())
    }

    pub async fn save_remote_config(&self, config: &RemoteConfig) -> Result<()> {
        self.save_kv("remote_config", config).await
    }

    pub async fn load_paired_devices(&self) -> Result<Vec<PairedDevice>> {
        Ok(self.load_kv("paired_devices").await?.unwrap_or_default())
    }

    pub async fn save_paired_devices(&self, devices: &[PairedDevice]) -> Result<()> {
        self.save_kv("paired_devices", &devices).await
    }

    /// 进程重启恢复：将遗留的运行中或待审批会话安全收敛为已中断（Cancelled）。
    pub async fn recover_sessions(&self) -> Result<Vec<SessionDetail>> {
        let mut sessions = self.list_sessions().await?;
        let now = now_millis();
        for s in &mut sessions {
            if matches!(
                s.status,
                SessionStatus::Running | SessionStatus::WaitingApproval
            ) {
                s.status = SessionStatus::Cancelled;
                s.updated_at = now;
                for t in &mut s.turns {
                    if matches!(
                        t.status,
                        SessionStatus::Running | SessionStatus::WaitingApproval
                    ) {
                        t.status = SessionStatus::Cancelled;
                        t.ended_at = Some(now);
                        t.error = Some("Daemon 已重启，上一轮执行已安全中断".into());
                    }
                }
                self.save_session(s).await?;
            }
        }
        Ok(sessions)
    }
}
