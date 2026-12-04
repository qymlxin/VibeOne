//! VibeOne CLI 与可复用客户端 SDK (`vibeone-cli`)。
//! 暴露干净的异步 `DaemonClient`，供命令行与未来 `crates/tui` (Ratatui) 直接复用。

pub mod client;

pub use client::DaemonClient;
