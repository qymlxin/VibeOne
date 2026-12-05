//! 纯 Rust `portable-pty` WebSocket 交互终端路由 (`/v2/terminal/ws`)。
//! 让 Electron 展示壳、Tauri 壳与浏览器预览均无需 `node-pty` 原生模块即可直连高性能 Rust PTY。

use axum::{
    extract::{
        Query,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    response::IntoResponse,
};
use futures_util::{SinkExt, StreamExt};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde::Deserialize;
use std::{
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::sync::mpsc;

#[derive(Deserialize)]
pub struct TerminalWsQuery {
    #[serde(default)]
    pub cwd: String,
    #[serde(default = "default_cols")]
    pub cols: u16,
    #[serde(default = "default_rows")]
    pub rows: u16,
}

fn default_cols() -> u16 {
    80
}

fn default_rows() -> u16 {
    24
}

pub async fn handle_terminal_ws(
    ws: WebSocketUpgrade,
    Query(query): Query<TerminalWsQuery>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| serve_pty_socket(socket, query))
}

async fn serve_pty_socket(socket: WebSocket, query: TerminalWsQuery) {
    let pty_system = native_pty_system();
    let Ok(pair) = pty_system.openpty(PtySize {
        rows: query.rows.max(8),
        cols: query.cols.max(20),
        pixel_width: 0,
        pixel_height: 0,
    }) else {
        return;
    };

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
    let dir = PathBuf::from(&query.cwd);
    if dir.is_dir() {
        cmd.cwd(dir);
    }

    let Ok(mut child) = pair.slave.spawn_command(cmd) else {
        return;
    };
    drop(pair.slave);

    let Ok(mut reader) = pair.master.try_clone_reader() else {
        let _ = child.kill();
        return;
    };
    let Ok(writer) = pair.master.take_writer() else {
        let _ = child.kill();
        return;
    };

    let master = Arc::new(Mutex::new(pair.master));
    let writer = Arc::new(Mutex::new(writer));
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();

    // 独立阻塞线程持续读取 PTY 输出字节流
    std::thread::spawn(move || {
        let mut buf = [0_u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if out_tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });

    let (mut ws_tx, mut ws_rx) = socket.split();

    let send_task = tokio::spawn(async move {
        while let Some(bytes) = out_rx.recv().await {
            if ws_tx.send(Message::Binary(bytes.into())).await.is_err() {
                break;
            }
        }
        let _ = ws_tx.close().await;
    });

    while let Some(Ok(msg)) = ws_rx.next().await {
        match msg {
            Message::Text(text) => {
                // 控制协议：`{"type":"resize","cols":100,"rows":30}` 或 `{"type":"input","data":"..."}`
                if text.starts_with('{')
                    && let Ok(val) = serde_json::from_str::<serde_json::Value>(&text)
                {
                    match val["type"].as_str() {
                        Some("resize") => {
                            let cols = val["cols"].as_u64().unwrap_or(80) as u16;
                            let rows = val["rows"].as_u64().unwrap_or(24) as u16;
                            if let Ok(guard) = master.lock() {
                                let _ = guard.resize(PtySize {
                                    rows: rows.max(4),
                                    cols: cols.max(12),
                                    pixel_width: 0,
                                    pixel_height: 0,
                                });
                            }
                            continue;
                        }
                        Some("input") => {
                            if let Some(data) = val["data"].as_str()
                                && let Ok(mut w) = writer.lock()
                            {
                                let _ = w.write_all(data.as_bytes());
                                let _ = w.flush();
                            }
                            continue;
                        }
                        _ => {}
                    }
                }
                if let Ok(mut w) = writer.lock() {
                    let _ = w.write_all(text.as_bytes());
                    let _ = w.flush();
                }
            }
            Message::Binary(bytes) => {
                if let Ok(mut w) = writer.lock() {
                    let _ = w.write_all(&bytes);
                    let _ = w.flush();
                }
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    send_task.abort();
    let _ = child.kill();
}
