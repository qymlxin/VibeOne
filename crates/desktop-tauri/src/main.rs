#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod browser;
mod commands;
mod daemon;
mod terminal;

use browser::BrowserManager;
use daemon::ManagedDaemon;
use terminal::TerminalManager;

fn main() {
    let managed_daemon = ManagedDaemon::new();
    let terminal_manager = TerminalManager::new();
    let browser_manager = BrowserManager::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(managed_daemon)
        .manage(terminal_manager)
        .manage(browser_manager)
        .invoke_handler(tauri::generate_handler![
            commands::daemon_connection,
            commands::restart_daemon,
            commands::choose_workspace,
            commands::open_external,
            commands::project_details,
            commands::desktop_notify,
            commands::notification_permission,
            commands::plugin_fetch,
            commands::terminal_open,
            commands::terminal_write,
            commands::terminal_resize,
            commands::terminal_close,
            commands::browser_open,
            commands::browser_layout,
            commands::browser_action,
        ])
        .run(tauri::generate_context!())
        .expect("启动 VibeOne Tauri 桌面应用失败");
}
