//! 共享 Daemon 客户端：负责自动发现 `~/.vibeone/daemon.json`、探活并按需拉起后台 Daemon。

use futures_util::StreamExt;
use reqwest::Client;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::sync::mpsc;
use tokio_tungstenite::connect_async;
use vibeone_daemon::{default_data_dir, read_discovery_file};
use vibeone_protocol::{
    AppSnapshot, ApprovalDecision, DaemonConnection, DaemonEvent, PluginInfo, SessionDetail,
    SessionSummary, Turn,
};

#[derive(Clone)]
pub struct DaemonClient {
    http: Client,
    pub connection: DaemonConnection,
}

impl DaemonClient {
    /// 直接使用给定地址和 Bearer Token 构造客户端。
    pub fn from_connection(connection: DaemonConnection) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self { http, connection }
    }

    /// 自动发现已运行的 `vibeone-daemon`（与 Desktop 共用同一实例）；若不存在则自动后台启动。
    pub async fn connect_or_spawn(data_dir: Option<PathBuf>) -> Result<Self, String> {
        let data_dir = data_dir.unwrap_or_else(default_data_dir);
        if let Some(conn) = read_discovery_file(&data_dir) {
            let client = Self::from_connection(conn);
            if client.health().await.is_ok() {
                return Ok(client);
            }
        }

        // 未发现可用 Daemon，尝试查找同目录下的 `vibeone-daemon` 可执行文件并后台启动
        let daemon_bin = resolve_daemon_binary();
        let mut cmd = std::process::Command::new(&daemon_bin);
        cmd.arg("--data-dir")
            .arg(&data_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        cmd.spawn().map_err(|e| {
            format!(
                "无法自动拉起 {} ({e})，请先手动执行 `vibeone serve` 或 `cargo run -p vibeone-daemon`",
                daemon_bin.display()
            )
        })?;

        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if let Some(conn) = read_discovery_file(&data_dir) {
                let client = Self::from_connection(conn);
                if client.health().await.is_ok() {
                    return Ok(client);
                }
            }
        }
        Err("等待 VibeOne Daemon 就绪超时".into())
    }

    pub async fn health(&self) -> Result<Value, String> {
        let resp = self
            .http
            .get(format!("{}/v2/health", self.connection.url))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("健康检查失败: {}", resp.status()));
        }
        resp.json().await.map_err(|e| e.to_string())
    }

    async fn get_json<T: DeserializeOwned>(&self, path: &str) -> Result<T, String> {
        let resp = self
            .http
            .get(format!("{}{path}", self.connection.url))
            .bearer_auth(&self.connection.token)
            .send()
            .await
            .map_err(|e| format!("请求失败: {e}"))?;
        parse_response(resp).await
    }

    async fn post_json<T: DeserializeOwned>(&self, path: &str, body: Value) -> Result<T, String> {
        let resp = self
            .http
            .post(format!("{}{path}", self.connection.url))
            .bearer_auth(&self.connection.token)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("请求失败: {e}"))?;
        parse_response(resp).await
    }

    pub async fn snapshot(&self) -> Result<AppSnapshot, String> {
        self.get_json("/v2/snapshot").await
    }

    pub async fn list_sessions(&self) -> Result<Vec<SessionSummary>, String> {
        self.get_json("/v2/sessions").await
    }

    pub async fn get_session(&self, session_id: &str) -> Result<SessionDetail, String> {
        self.get_json(&format!("/v2/sessions/{session_id}")).await
    }

    pub async fn create_session(
        &self,
        workspace_path: &Path,
        title: Option<String>,
        loop_plugin: Option<String>,
    ) -> Result<SessionDetail, String> {
        self.post_json(
            "/v2/sessions",
            json!({
                "workspacePath": workspace_path,
                "projectId": null,
                "profileId": null,
                "title": title,
                "loopPlugin": loop_plugin,
                "avatarColor": null,
                "avatarShape": null,
            }),
        )
        .await
    }

    pub async fn send_message(&self, session_id: &str, content: &str) -> Result<Turn, String> {
        self.post_json(
            &format!("/v2/sessions/{session_id}/messages"),
            json!({ "content": content }),
        )
        .await
    }

    pub async fn resolve_approval(
        &self,
        session_id: &str,
        approval_id: &str,
        decision: ApprovalDecision,
    ) -> Result<Value, String> {
        self.post_json(
            &format!("/v2/sessions/{session_id}/approvals/{approval_id}"),
            json!({ "decision": decision }),
        )
        .await
    }

    pub async fn cancel_turn(&self, session_id: &str) -> Result<Value, String> {
        self.post_json(&format!("/v2/sessions/{session_id}/cancel"), json!({}))
            .await
    }

    pub async fn list_plugins(&self) -> Result<Vec<PluginInfo>, String> {
        self.get_json("/v2/plugins").await
    }

    pub async fn toggle_plugin(&self, plugin_id: &str, enabled: bool) -> Result<PluginInfo, String> {
        self.post_json(
            &format!("/v2/plugins/{plugin_id}/toggle"),
            json!({ "enabled": enabled }),
        )
        .await
    }

    /// 订阅 WebSocket 实时事件流，返回接收通道。
    pub async fn subscribe_events(
        &self,
        session_id: Option<&str>,
    ) -> Result<mpsc::UnboundedReceiver<DaemonEvent>, String> {
        let mut ws_url = format!("{}?token={}", self.connection.ws_url, self.connection.token);
        if let Some(sid) = session_id {
            ws_url.push_str(&format!("&sessionId={sid}"));
        }
        let (ws_stream, _) = connect_async(&ws_url)
            .await
            .map_err(|e| format!("连接 WebSocket 失败: {e}"))?;
        let (_write, mut read) = ws_stream.split();
        let (tx, rx) = mpsc::unbounded_channel();

        tokio::spawn(async move {
            while let Some(Ok(msg)) = read.next().await {
                if let Ok(txt) = msg.into_text()
                    && let Ok(evt) = serde_json::from_str::<DaemonEvent>(&txt)
                    && tx.send(evt).is_err()
                {
                    break;
                }
            }
        });
        Ok(rx)
    }
}

async fn parse_response<T: DeserializeOwned>(resp: reqwest::Response) -> Result<T, String> {
    let status = resp.status();
    let txt = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        if let Ok(err_val) = serde_json::from_str::<Value>(&txt)
            && let Some(msg) = err_val["error"].as_str()
        {
            return Err(format!("服务端错误 ({status}): {msg}"));
        }
        return Err(format!("服务端错误 ({status}): {txt}"));
    }
    serde_json::from_str(&txt).map_err(|e| format!("响应解析失败: {e}"))
}

fn resolve_daemon_binary() -> PathBuf {
    if let Ok(exe) = std::env::current_exe()
        && let Some(dir) = exe.parent()
    {
        let name = if cfg!(windows) {
            "vibeone-daemon.exe"
        } else {
            "vibeone-daemon"
        };
        let sibling = dir.join(name);
        if sibling.is_file() {
            return sibling;
        }
    }
    PathBuf::from("vibeone-daemon")
}
