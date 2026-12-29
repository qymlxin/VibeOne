# 0001 · Electron desktop shell and Rust Host

[简体中文](0001-electron-shell-rust-host.zh-CN.md) · [Original record](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0001-electron-shell-rust-host.md)

## Historical decision

The desktop moved from Tauri to Electron to reuse the React interface, support Chromium web pages and isolate browser sessions. It embedded separate WebContentsViews. The larger package and ongoing Electron upgrades were the trade-offs. Keeping a separate Rust Host preserved sessions, plugin execution and approval state through the shell migration. The old build staged resources under `target/desktop-resources`.

## Current scope

[0004](0004-chat-hosts.md) and [0005](0005-personal-first.md) retain the client and Host boundary. The original ACP transport is retired. Only the official Codex and Claude Agent SDKs may perform coding work. Follow the [current build guide](../guides/chat-build.md).
