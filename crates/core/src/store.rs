//! v2 轻量 SQLite 持久化层。
//! 管理工作区、会话快照、增量事件日志与全局配置/插件开关状态。

use serde::{Deserialize, Serialize};
use sqlx::{
    Row, SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
};
use std::{
    collections::HashMap,
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use vibeone_protocol::{DaemonEvent, RuntimeConfig, SessionDetail, SessionStatus, Workspace};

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
    /// 用户显式覆写的启用状态 (plugin_id -> enabled)。
    #[serde(default)]
    pub enabled_overrides: HashMap<String, bool>,
    /// 用户手动安装的本地外部插件目录路径列表。
    #[serde(default)]
    pub installed_paths: Vec<String>,
}

#[derive(Clone)]
pub struct V2Store {
    pool: SqlitePool,
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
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

        let store = Self { pool };
        store.init_schema().await?;
        Ok(store)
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

    pub async fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        let rows = sqlx::query(
            "SELECT id, path, name, added_at FROM workspaces ORDER BY added_at ASC",
        )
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
        let rows =
            sqlx::query("SELECT payload FROM sessions ORDER BY updated_at DESC")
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

    pub async fn load_config(&self) -> Result<RuntimeConfig> {
        let row = sqlx::query("SELECT value FROM kv_state WHERE key='runtime_config'")
            .fetch_optional(&self.pool)
            .await?;
        match row {
            Some(r) => {
                let raw: String = r.try_get("value")?;
                Ok(serde_json::from_str(&raw).unwrap_or_default())
            }
            None => Ok(RuntimeConfig::default()),
        }
    }

    pub async fn save_config(&self, config: &RuntimeConfig) -> Result<()> {
        let raw = serde_json::to_string(config)?;
        sqlx::query(
            "INSERT INTO kv_state(key, value) VALUES('runtime_config', ?)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .bind(raw)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn load_plugin_state(&self) -> Result<PluginPersistState> {
        let row = sqlx::query("SELECT value FROM kv_state WHERE key='plugin_state'")
            .fetch_optional(&self.pool)
            .await?;
        match row {
            Some(r) => {
                let raw: String = r.try_get("value")?;
                Ok(serde_json::from_str(&raw).unwrap_or_default())
            }
            None => Ok(PluginPersistState::default()),
        }
    }

    pub async fn save_plugin_state(&self, state: &PluginPersistState) -> Result<()> {
        let raw = serde_json::to_string(state)?;
        sqlx::query(
            "INSERT INTO kv_state(key, value) VALUES('plugin_state', ?)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .bind(raw)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// 进程重启恢复：将遗留的运行中或待审批会话安全收敛为已中断（Cancelled）。
    pub async fn recover_sessions(&self) -> Result<Vec<SessionDetail>> {
        let mut sessions = self.list_sessions().await?;
        let now = now_millis();
        for s in &mut sessions {
            if matches!(s.status, SessionStatus::Running | SessionStatus::WaitingApproval) {
                s.status = SessionStatus::Cancelled;
                s.updated_at = now;
                for t in &mut s.turns {
                    if matches!(t.status, SessionStatus::Running | SessionStatus::WaitingApproval) {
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
