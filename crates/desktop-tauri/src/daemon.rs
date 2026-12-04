//! 桌面端共享 Daemon 生命周期管理。
//! 启动时优先发现 `~/.vibeone/daemon.json` 中已由 CLI 启动的活跃 Daemon；若未运行则在应用进程内拉起嵌入式 Daemon，保证双端实时会话互通。

use std::{path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use vibeone_daemon::{DaemonOptions, RunningDaemon, default_data_dir, read_discovery_file, start_daemon};
use vibeone_protocol::DaemonConnection;

pub struct ManagedDaemon {
    inner: Arc<Mutex<Option<RunningDaemon>>>,
    data_dir: PathBuf,
}

impl ManagedDaemon {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
            data_dir: default_data_dir(),
        }
    }

    pub async fn ensure_connected(&self) -> Result<DaemonConnection, String> {
        let mut guard = self.inner.lock().await;
        if let Some(running) = guard.as_ref() {
            return Ok(running.connection.clone());
        }

        // 先尝试附着到已运行的外部 Daemon（例如 CLI 先启动了 `vibeone serve`）
        if let Some(conn) = read_discovery_file(&self.data_dir)
            && probe_health(&conn.url).await
        {
            return Ok(conn);
        }

        let initial_workspace = std::env::current_dir().ok();
        let running = start_daemon(DaemonOptions {
            data_dir: self.data_dir.clone(),
            initial_workspace,
            port: 0,
            write_discovery: true,
        })
        .await?;

        let conn = running.connection.clone();
        *guard = Some(running);
        Ok(conn)
    }

    pub async fn restart(&self) -> Result<DaemonConnection, String> {
        let mut guard = self.inner.lock().await;
        if let Some(existing) = guard.take() {
            existing.shutdown().await;
        }
        let initial_workspace = std::env::current_dir().ok();
        let running = start_daemon(DaemonOptions {
            data_dir: self.data_dir.clone(),
            initial_workspace,
            port: 0,
            write_discovery: true,
        })
        .await?;
        let conn = running.connection.clone();
        *guard = Some(running);
        Ok(conn)
    }
}

async fn probe_health(url: &str) -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    else {
        return false;
    };
    let Ok(resp) = client.get(format!("{url}/v2/health")).send().await else {
        return false;
    };
    resp.status().is_success()
}
