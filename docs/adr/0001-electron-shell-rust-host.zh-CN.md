# 0001 · Electron 桌面端与 Rust Host

[English](0001-electron-shell-rust-host.md) · [原始记录](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0001-electron-shell-rust-host.md)

## 历史决策

桌面端从 Tauri 迁移到 Electron，以复用 React 界面、支持 Chromium 网页并隔离浏览器会话。网页分别嵌入独立的 WebContentsView，代价是安装包更大且需维护 Electron 升级。独立 Rust Host 在迁移期间保留会话、插件执行与审批状态。旧版资源准备目录为 `target/desktop-resources`。

## 当前范围

[0004](0004-chat-hosts.zh-CN.md) 和 [0005](0005-personal-first.zh-CN.md) 保留接入端与 Host 的边界。早期 ACP 通道已停用。编码智能体只允许使用官方 Codex SDK 和 Claude Agent SDK。构建请遵循[当前指南](../guides/chat-build.zh-CN.md)。
