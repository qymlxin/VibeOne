//! 基于 `portable-pty` 的纯 Rust 交互式终端管理（替代 Electron 时代的 node-pty）。
//! 同时向前端推送原始字节 `bytes` 与 UTF-8 文本 `data`，保证 xterm.js 完整渲染 ANSI 色彩、光标控制与中文宽字符。

use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde_json::json;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter};

struct TerminalInstance {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, TerminalInstance>>>,
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn open(
        &self,
        app: AppHandle,
        id: Option<String>,
        cwd: String,
        cols: u16,
        rows: u16,
    ) -> Result<String, String> {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(8),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("创建 PTY 失败: {e}"))?;

        let shell = if cfg!(windows) {
            std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
        } else {
            std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
        };
        let mut cmd = CommandBuilder::new(&shell);
        if !cfg!(windows) {
            cmd.arg("-l");
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let dir = PathBuf::from(&cwd);
        if dir.is_dir() {
            cmd.cwd(dir);
        }

        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("启动交互终端失败: {e}"))?;
        drop(pair.slave);

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("打开终端输出流失败: {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("打开终端输入流失败: {e}"))?;

        let session_id = id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let id_reader = session_id.clone();
        let sessions_ref = Arc::clone(&self.sessions);

        std::thread::spawn(move || {
            let mut buf = [0_u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let chunk = &buf[..n];
                        let text = String::from_utf8_lossy(chunk).to_string();
                        let _ = app.emit(
                            "terminal://data",
                            json!({
                                "id": id_reader,
                                "data": text,
                                "bytes": chunk,
                            }),
                        );
                    }
                }
            }
            let _ = app.emit("terminal://exit", json!({ "id": id_reader, "code": 0 }));
            if let Ok(mut guard) = sessions_ref.lock() {
                guard.remove(&id_reader);
            }
        });

        self.sessions.lock().expect("terminals poisoned").insert(
            session_id.clone(),
            TerminalInstance {
                master: pair.master,
                writer,
                child,
            },
        );
        Ok(session_id)
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let mut guard = self.sessions.lock().expect("terminals poisoned");
        let inst = guard.get_mut(id).ok_or("终端会话已关闭")?;
        inst.writer
            .write_all(data.as_bytes())
            .and_then(|_| inst.writer.flush())
            .map_err(|e| format!("写入终端失败: {e}"))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let guard = self.sessions.lock().expect("terminals poisoned");
        let inst = guard.get(id).ok_or("终端会话已关闭")?;
        inst.master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(12),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("调整终端尺寸失败: {e}"))
    }

    pub fn close(&self, id: &str) -> Result<(), String> {
        let mut guard = self.sessions.lock().expect("terminals poisoned");
        if let Some(mut inst) = guard.remove(id) {
            let _ = inst.child.kill();
        }
        Ok(())
    }
}
