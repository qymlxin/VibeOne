---
title: 快速开始与环境配置
description: 从零搭建 VibeOne v2 本地开发环境，配置 Codex / Claude ACP 与 ReAct 引擎，并体验桌面端与 CLI 实时互通。
---

# 快速开始与环境配置

VibeOne v2 采用 **「共享 Rust Daemon（微内核） + 严格 TypeScript Electron 展示壳层 + Rust CLI」** 架构。本指南介绍如何在本地快速启动并配置你的编码 Agent 环境。

## 环境要求

| 依赖项 | 最低版本 | 用途说明 |
|---|---|---|
| Rust 工具链 (`rustc` / `cargo`) | `1.85+` | 编译 `vibeone-daemon`、`vibeone-cli` 及核心微内核 crate |
| Node.js | `22.x` | 构建前端（Vite）、运行严格 TS 启动脚本与 ACP 适配器 |
| npm | `10.x` | Workspace 依赖管理 |
| 外部 Coding Agent（可选） | `codex-acp` / `claude-agent-acp` | 通过 ACP v2 协议接入 Codex 或 Claude Code |

## 安装依赖并启动桌面端

在仓库根目录依次执行：

```bash
# 1. 安装前端与 ACP 适配器依赖
npm install

# 2. 启动本地开发模式（自动编译 Rust Daemon、清理残留旧进程并拉起 Electron）
npm run desktop:dev
```

::: tip 自动环境维护
`npm run desktop:dev`（[scripts/dev-electron.ts](https://github.com)）启动前会自动检测并清理上一轮残留的开发态 `vibeone-daemon` 进程，同时自动把本机 `nvm`、`volta`、`fnm`、`~/.cargo/bin`、`/opt/homebrew/bin` 等常用开发目录补充到子进程 `PATH` 中，避免 GUI 启动时出现 `exit 127` 找不到命令的问题。
:::

## 配置 Agent 引擎档案

打开左侧边栏底部 **设置 → Agent 配置**，即可管理多个运行档案（Profile），并在输入框右下角一键热切换：

1. **ACP 外部 Coding Agent（推荐）**
   - 引擎插件选择 `builtin.loop.acp`。
   - 填写 `acpCommand`（如 `codex-acp` 或 `claude-agent-acp`），系统会自动从项目 `node_modules/.bin`、`~/.vibeone/node_modules/.bin` 或全局 `PATH` 解析可执行路径。
   - 内置**长驻进程池（Session Pool）**，同一会话的多轮对话复用同一个 ACP 进程，零冷启动延迟。
2. **内置 ReAct 引擎（OpenAI 兼容 API）**
   - 引擎插件选择 `builtin.loop.react`。
   - 填写 `Base URL`、`API Key` 与模型名称，支持原生 OpenAI SSE 流式输出（`stream: true`）以及沙箱化工作区读写、搜索与终端工具。

## 桌面端与 CLI 实时互通

任意会话顶栏右侧点击 **终端互通** 即可复制接管命令：

```bash
vibeone attach <session_id>
```

在终端中运行后，CLI 与桌面端实时共享同一份 WebSocket 事件流：你在终端发起的任务、审批确认与工具输出会同步呈现在桌面界面中，反之亦然。

## 常用构建与检验命令

```bash
# 全仓检查：Web + Electron TS 类型检查、Vite 生产包、Rust 全量测试与 Tauri 检查
npm run check

# 单独编译 Electron 严格 TypeScript 壳层
npm run build:electron -w @vibeone/desktop

# 单独编译 Rust 守护进程
cargo build -p vibeone-daemon
```
