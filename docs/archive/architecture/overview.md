---
title: v2 纯 Rust 微内核架构
description: 全面阐述 VibeOne v2 的纯 Rust 微内核、轻量化严格 TypeScript Electron 展示壳层、共享守护进程与核心 API 契约。
---

# v2 纯 Rust 微内核架构

VibeOne v2 的核心架构原则是：**核心业务 100% 沉淀在 Rust 微内核与共享 Daemon 中，桌面端壳层保持极致轻量与严格 TypeScript 类型安全**。

## 分层架构总览

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    展示层与多端接入（共享同一 Daemon）                     │
│  Electron 严格 TS 壳层 (React + Tailwind + Radix + WebContentsView)      │
│  Rust CLI (`vibeone attach`)  ·  局域网移动端 Web (`?remote=1`)           │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ HTTP REST (`/v2/*`) + WebSocket (`/v2/events`, `/v2/terminal/ws`)
┌───────────────────────────────▼─────────────────────────────────────────┐
│                 vibeone-daemon (Axum HTTP / WS / PTY 服务)               │
│  鉴权中间件 · 发现文件 (~/.vibeone/daemon.json) · 远程配对 · 终端 PTY     │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │
┌───────────────────────────────▼─────────────────────────────────────────┐
│                     vibeone-core (VibeOneKernel)                        │
│  会话状态机 · 排队调度 · Agent Team & Master 保护 · 单聊转 Agent · SQLite │
│  审批与补充输入门控 · 插件注册表与调用总线                                 │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │
┌───────────────────────────────▼─────────────────────────────────────────┐
│                   vibeone-plugins-builtin & agent-client                │
│  builtin.loop.acp (ACP v2 长驻池 + Base64/ANSI 清洗 + 交错消息分段)       │
│  builtin.loop.react · builtin.model.openai (SSE) · builtin.tools.workspace│
└─────────────────────────────────────────────────────────────────────────┘
```

## Workspace Crate 职责划分

| Crate / 目录 | 职责说明 |
|---|---|
| `crates/protocol` | 全链路统一类型契约（`SessionDetail`、`Turn`、`TrajectoryStep`、`SpaceAgent`、`SpaceGroup`、`DaemonEvent`） |
| `crates/plugins-builtin` | 内置 ACP v2 长驻池插件、ReAct 循环、OpenAI SSE 模型插件、沙箱化工作区工具与无截断文件预览接口 |
| `crates/agent-client` | ACP v2 协议通信客户端，负责外部 Coding Agent 握手、权限回调与取消控制 |
| `crates/core` | `VibeOneKernel` 核心调度引擎与 SQLite 持久化存储层 |
| `crates/daemon` | 共享本地 HTTP + WebSocket 控制面、`portable-pty` 交互式终端与局域网远程服务 |
| `crates/cli` | Rust 命令行工具，支持终端直连与 `vibeone attach` 实时接管桌面端会话 |
| `apps/desktop/electron` | 极简纯 TypeScript Electron 壳层（0 `node-pty`、自动拉起/附着 Rust Daemon、原生 `WebContentsView` 与系统访达/默认应用桥接） |
| `apps/desktop/src` | React 19 + Tailwind CSS v4 + Radix UI + `@pierre/diffs` + `xterm.js` 紧凑型桌面界面 |

## 核心新增 API 契约速查

| 接口 | 方法 | 说明 |
|---|---|---|
| `/v2/sessions/{id}/promote-agent` | `POST` | 将普通单聊配置预设并升级为正式 Agent（保留历史会话，升级后可加入 Agent Team） |
| `/v2/spaces/groups` | `POST` | 创建 Agent Team（自动生成不可删除的默认 `Master` 总控指挥官及其专属持久会话） |
| `/v2/spaces/groups/{id}/members` | `PUT` | 更新 Agent Team 成员（强制保留 `Master` 且仅允许加入具备预设的 Agent） |
| `/v2/workspace/preview` | `GET` | 完整无截断读取工作区或 `/tmp` 产物文件，返回 `previewType`（`svg`/`html`/`markdown`/`image`/`code`） |
| `/v2/terminal/ws` | `GET (WS)` | 纯 Rust `portable-pty` 交互式终端双向 WebSocket 通道 |

## 本地预览与部署文档站点

文档目录完全遵循 VitePress 规范，部署时仅需在文档工程或 CI 中执行：

```bash
# 本地预览 VitePress 文档站点
npx vitepress dev docs

# 构建静态站点产物（输出至 docs/.vitepress/dist）
npx vitepress build docs
```
