# VibeOne v2 架构设计与重构说明

VibeOne v2 完成向 **全 Rust 微内核 + 全插件化引擎 + 共享 Daemon/CLI 实时互通 + Tauri v2 桌面壳 + Tailwind CSS v4 / shadcn/ui** 的整体演进。

## 1. Crate 分层与轻量化结构

```text
vibeone-desktop-tauri  (Tauri v2 原生壳 + portable-pty 交互终端 + 嵌入式 Daemon 管理)
vibeone-cli            (CLI 客户端 + 可被未来 crates/tui Ratatui 复用的 DaemonClient)
        │                       │
        └──────── HTTP / WS ────┘
                     ▼
             vibeone-daemon (127.0.0.1 REST + WS 控制面，写入 ~/.vibeone/daemon.json)
                     │
                     ▼
               vibeone-core (VibeOneKernel 无头调度器 + SQLite v2 存储 + 统一插件注册中心)
                     │
        ┌────────────┴────────────┐
        ▼                         ▼
vibeone-plugins-builtin      外部 stdio JSON-RPC 2.0 插件
(ReAct / ACP / Model / Tools) (Rust / TypeScript / Python 等任意语言)
        │
        ▼
vibeone-protocol (纯数据契约：会话、Execution Trajectory 步骤、插件清单、Daemon 事件)
```

- **`crates/protocol`**：零重依赖共享类型库，定义 `SessionDetail`、`Turn`、`TrajectoryStep`（`Reasoning` / `ToolCall` / `FileDiff` / `Approval` / `Notice`）、`PluginManifest`、`DaemonConnection` 与 `DaemonEvent`。
- **`crates/plugins-builtin`**：纯 Rust 官方默认插件包（零 Node.js 运行时依赖）：
  - `builtin.loop.react`：ReAct 多步推理执行引擎，协调模型、工具与审批门控。
  - `builtin.loop.acp`：复用 `crates/agent-client`，通过 ACP v2 接入 Claude Code ACP、Codex ACP 等外部 Coding Agent。
  - `builtin.model.openai`：兼容 OpenAI / DeepSeek / Ollama `/chat/completions` 接口，未配置 Key 时自动切换本地工作区多步演示规划器。
  - `builtin.tools.workspace`：沙箱化文件树（广度优先遍历）、安全行号读文件、全文检索、Git 分支与 Diff 检查、`shell_exec`（强制经过审批门控）。
- **`crates/core`**：无头核心 `VibeOneKernel`，负责会话生命周期、SQLite 持久化（`<data_dir>/vibeone_v2.sqlite3`）、崩溃中断恢复、插件注册与调度总线，以及阻塞式跨端审批门控。
- **`crates/daemon`**：轻量本地 HTTP + WebSocket 控制面（Bearer Token 鉴权），并将连接描述符原子写入 `~/.vibeone/daemon.json`（权限 `0600`）。
- **`crates/cli`**：命令行客户端（`vibeone`）及公开 `DaemonClient` 库模块，未来实现 `crates/tui`（Ratatui）时无需重写内核与会话状态逻辑。
- **`crates/desktop-tauri`**：Tauri v2 桌面端，替代 Electron 与 `node-pty`，使用纯 Rust `portable-pty` 提供原生终端，并自动发现或拉起共享 `vibeone-daemon`。

## 2. 桌面端与 CLI / TUI 实时会话互通机制

1. **单实例共享发现**：无论先启动桌面端还是 CLI，最先启动的一方写入 `~/.vibeone/daemon.json`（含 `url`、`wsUrl`、`token`、`pid`、`dataDir`）。后启动的一方通过 `/v2/health` 探活后直接附着，而非起第二个孤立后端。
2. **统一事件流同步**：`VibeOneKernel` 所有 `TurnStarted`、`StepUpserted`、`AssistantDelta`、`ApprovalRequested`、`ApprovalResolved`、`TurnCompleted` 事件同时持久化并经由 `/v2/events` WebSocket 实时广播。
3. **跨端审批解除阻塞**：在桌面端点击 **允许一次 / 始终允许 / 拒绝**，或在终端执行 `vibeone attach <session_id>` 后输入 `/approve`、`/always`、`/deny`，均会解除内核挂起的同一条 `oneshot` 审批通道并双向同步轨迹状态。

## 3. 全插件化规划与扩展协议

核心能力统一抽象为 5 类 `PluginCapability`：
- `agent_loop`（对话执行循环引擎）
- `agent_acp`（ACP 协议外部 Coding Agent 桥接）
- `model_provider`（大语言模型补全提供者）
- `tool_provider`（工作区或第三方工具集）
- `ui_panel`（桌面端界面扩展面板）

外部语言无关插件只需在 `~/.vibeone/plugins/<name>`、工作区 `.vibeone/plugins/<name>` 或桌面端“插件中心”挂载目录下提供 `plugin.json`，并通过标准输入输出实现换行分隔的 JSON-RPC 2.0（`tools/list`、`tools/call` 等方法）即可接入，不绑定特定编程语言或内部仓库路径。

## 4. 全功能工作台模块与对话执行轨迹

- **完全清理历史 CSS**：移除了原有 16 个旧版样式文件及 Electron 桥接代码，唯一样式入口为 `apps/desktop/src/styles/globals.css`（Tailwind CSS v4 `@import "tailwindcss";` + `@theme` 亮/暗双语义主题，支持自定义强调色）。
- **多项目与多 Agent 协作空间 (`features/sidebar/`, `features/spaces/`)**：
  - 支持项目切换器（带 Git 分支探测）、新建工程项目与绑定多目录。
  - 支持空间 Agent 角色管理、团队协作预设模板（如「架构 + 全栈 + 审查」三人组）以及 `@Agent` 多 Agent 群聊。
- **富交互输入与执行轨迹 (`features/chat/`, `components/trajectory/`)**：
  - 输入框支持 `@` 模糊引用工作区文件或空间 Agent、`/` 呼出内置命令与 `.agents/skills` 本地技能、图片与文本附件上传、运行中自动排队队列（暂停/继续/撤回）以及多轮快速定位。
  - `TurnTrajectory`：顶部实时脉冲状态与耗时胶囊 + 垂直步骤导轨，包含可折叠思考链、连续文件读取 Chip 聚合、等宽命令终端卡、彩色 Diff 卡片、琥珀内联审批卡片及结构化 `InputRequest` 表单卡片。
- **7 合 1 可拖拽上下文面板 (`features/workspace-panel/`)**：
  - `SplitHandle` 支持拖拽调节面板宽度；多标签工作区涵盖 **文件浏览器（可采集为产物）**、**Git 变更与本轮变更快照**、**多实例 `portable-pty` 交互终端**、**内置网页预览**、**已保存产物**、**执行记录明细** 及基于 ImportMap 动态挂载外部 `app.mjs` 的 **插件面板**。
- **全屏 9 模块设置中心与手机远程接入 (`features/settings/`, `features/remote/`)**：
  - 覆盖 **常规、外观（主题/强调色定制）、通知、Agent 与档案（含 Probe 连通性探测）、项目与目录、已归档对话（搜索/恢复/删除）、插件中心（本地清单权限预检/Git 安装/Schema 自动表单）、远程连接（局域网启停/SVG 二维码/6 位配对码/设备审批与撤销）与数据与诊断**。

## 5. 常用开发、测试与构建命令

```bash
# 运行全部前后端校验（TypeScript 类型检查 + Vite 构建 + Rust 单元/互通集成测试 + Tauri 编译检查）
npm run check

# 单独启动共享 Daemon
npm run daemon

# 使用 CLI 管理或附着会话（与桌面端实时互通）
npm run cli -- status
npm run cli -- list
npm run cli -- attach <SESSION_ID>

# 启动 Tauri v2 桌面端开发模式
npm run desktop:dev

# 打包 Tauri v2 桌面安装包
npm run desktop:bundle
```
