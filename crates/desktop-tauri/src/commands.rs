//! Tauri v2 原生桌面命令集（替代 Electron IPC）。

use crate::{
    browser::{BrowserBounds, BrowserManager},
    daemon::ManagedDaemon,
    terminal::TerminalManager,
};
use serde::Serialize;
use std::path::Path;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tokio::process::Command;
use vibeone_daemon::default_data_dir;
use vibeone_plugins_builtin::tools_workspace::inspect_git_summary;
use vibeone_protocol::DaemonConnection;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetails {
    pub path: String,
    pub name: String,
    pub is_repo: bool,
    pub branch: String,
    pub dirty: bool,
    pub home_directory: String,
}

#[tauri::command]
pub async fn daemon_connection(
    daemon: State<'_, ManagedDaemon>,
) -> Result<DaemonConnection, String> {
    daemon.ensure_connected().await
}

#[tauri::command]
pub async fn restart_daemon(
    daemon: State<'_, ManagedDaemon>,
) -> Result<DaemonConnection, String> {
    daemon.restart().await
}

#[tauri::command]
pub async fn choose_workspace(app: AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("无法打开外部链接: {e}"))
}

#[tauri::command]
pub async fn project_details(path: String) -> Result<ProjectDetails, String> {
    let p = Path::new(&path);
    if !p.is_dir() {
        return Err(format!("工作区目录不存在: {path}"));
    }
    let git = inspect_git_summary(p).await;
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| path.clone());
    let home_directory = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_default();
    Ok(ProjectDetails {
        path,
        name,
        is_repo: git.is_repo,
        branch: git.branch,
        dirty: git.dirty,
        home_directory,
    })
}

#[tauri::command]
pub fn notification_permission() -> serde_json::Value {
    serde_json::json!({
        "status": "granted",
        "source": "tauri-native"
    })
}

#[tauri::command]
pub async fn desktop_notify(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| format!("发送桌面通知失败: {e}"))
}

#[tauri::command]
pub async fn plugin_fetch(repo_url: String) -> Result<String, String> {
    let trimmed = repo_url.trim();
    if trimmed.is_empty() {
        return Err("仓库地址不能为空".into());
    }
    let repo_name = trimmed
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("plugin")
        .trim_end_matches(".git")
        .to_string();
    let plugins_dir = default_data_dir().join("plugins");
    std::fs::create_dir_all(&plugins_dir).map_err(|e| e.to_string())?;
    let target = plugins_dir.join(&repo_name);

    let out = if target.join(".git").is_dir() {
        Command::new("git")
            .args(["pull", "--ff-only"])
            .current_dir(&target)
            .output()
            .await
            .map_err(|e| format!("执行 git pull 失败: {e}"))?
    } else {
        Command::new("git")
            .args(["clone", "--depth", "1", trimmed])
            .arg(&target)
            .output()
            .await
            .map_err(|e| format!("执行 git clone 失败: {e}"))?
    };

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("拉取插件仓库失败: {stderr}"));
    }
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn terminal_open(
    app: AppHandle,
    terminal: State<'_, TerminalManager>,
    id: Option<String>,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    terminal.open(app, id, cwd, cols, rows)
}

#[tauri::command]
pub fn terminal_write(
    terminal: State<'_, TerminalManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    terminal.write(&id, &data)
}

#[tauri::command]
pub fn terminal_resize(
    terminal: State<'_, TerminalManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    terminal.resize(&id, cols, rows)
}

#[tauri::command]
pub fn terminal_close(terminal: State<'_, TerminalManager>, id: String) -> Result<(), String> {
    terminal.close(&id)
}

#[tauri::command]
pub fn browser_open(
    app: AppHandle,
    browser: State<'_, BrowserManager>,
    id: String,
    address: String,
    bounds: BrowserBounds,
) -> Result<(), String> {
    browser.open(&app, id, address, bounds)
}

#[tauri::command]
pub fn browser_layout(
    browser: State<'_, BrowserManager>,
    id: String,
    bounds: BrowserBounds,
    visible: bool,
) -> Result<(), String> {
    browser.layout(&id, bounds, visible)
}

#[tauri::command]
pub fn browser_action(
    app: AppHandle,
    browser: State<'_, BrowserManager>,
    id: String,
    action: String,
    address: Option<String>,
) -> Result<(), String> {
    browser.action(&app, &id, &action, address)
}
