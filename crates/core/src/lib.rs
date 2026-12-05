//! VibeOne v2 无头微内核 (`vibeone-core`)。
//! 提供可被 Tauri 桌面端、共享 Daemon、CLI 与未来 TUI 复用的会话调度、SQLite 持久化、插件总线与审批门控。

pub mod kernel;
pub mod onboarding;
pub mod registry;
pub mod store;

pub use kernel::VibeOneKernel;
pub use registry::PluginRegistry;
pub use store::V2Store;
