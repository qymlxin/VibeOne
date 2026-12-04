//! VibeOne v2 共享协议与领域契约定义。
//! 该 crate 保持轻量且零重依赖，供微内核、内置插件、Daemon、CLI 与未来 TUI 共同复用。

pub mod config;
pub mod daemon;
pub mod plugin;
pub mod session;
pub mod trajectory;

pub use config::*;
pub use daemon::*;
pub use plugin::*;
pub use session::*;
pub use trajectory::*;
