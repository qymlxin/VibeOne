# 0004 · 多端接入的聊天 Host

[English](0004-chat-hosts.md) · [原版项目空间](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md)

恢复[原桌面版](0001-electron-shell-rust-host.zh-CN.md)关窗后继续工作、项目空间、独立与群组对话、任务队列、执行记录、上下文工具与应用扩展。沿用[官方 SDK 与人工决策边界](../../delivery/docs/adr/0002-delivery-platform.zh-CN.md)和[Go 并发方案](../../delivery/docs/adr/0003-distributed-delivery.zh-CN.md)。本次调整两份交付决策的产品边界。需求、评审、业务审批、运维、业务工作进程与存储归属可独立启动的交付系统。聊天启动无需交付表或接口。已有部署独立保留。

| 组件 | 职责 |
| --- | --- |
| 本地 Host | Rust 独立进程，私有回环监听，SQLite 持久会话与命令回执 |
| 服务端 Host | Go API 副本，共享 PostgreSQL，项目授权、队列和互斥领取 |
| 接入端 | 浏览器、移动视口或 Electron 窗口里的 React 界面。选择 Host 并展示其状态，独立接入端关窗不结束 Host 或任务。 |
| 执行节点 | 独立进程，指定工作目录、机器凭据，仅接官方 Codex 和 Claude Agent SDK。会话内按 Agent 隔离 SDK 上下文，不静默更换引擎或上下文。 |
| 扩展 | 显式启用的动作与面板。独立业务应用有自己的来源、数据、身份和发布周期。扩展不能代签审批、增加模型通道或读取模型密钥。 |

两种 Host 使用一套契约。个人对话归属本地 Host。多个接入端连接同一个 Host 可继续对话。切换 Host 不会跨信任边界复制数据。原工程、登录状态与数据库均保留。用隔离数据验证契约和界面，覆盖失败恢复、并发提交、命令重放、成员隔离、移动与桌面布局、断线、插件权限、执行节点离线。验证中仅由测试替身产生模型输出。

工作台参考[原 App SDK](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/app.ts)与 [Orca](https://github.com/stablyai/orca)。扩展运行位置参考 [VS Code 扩展宿主](https://code.visualstudio.com/api/advanced-topics/extension-host)。接入端遵守 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)，执行节点使用 [Codex](https://developers.openai.com/codex/sdk/) 与 [Claude](https://platform.claude.com/docs/en/agent-sdk/sessions) 官方会话接口。

## 个人桌面包

[Mac 个人应用](../guides/personal-desktop.zh-CN.md)同时管理私有 Rust Host 和单独的 SDK 进程。[临时桌面授权](../design/chat/desktop-grants.zh-CN.md)仅适用于本次启动和一个经确认的项目。用户通过隔离设置窗口授权，聊天界面和插件不接收厂商密钥。退出应用会停止其自有进程。服务端和独立接入端不导入这些设置或使用个人登录。

## 编译边界

[个人工作区决策](0005-personal-first.zh-CN.md)保留两个接入端共用的 Rust 插件注册器。验证 WebAssembly 模块无外部能力导入，函数导出仅包含插件生命周期。[统一工作区决策](0006-one-workspace.zh-CN.md)保留独立的[交付规划器](../../delivery/crates/client-core/)和客户端需求空间。本地原生 Host 独立运行，无需加载 WebAssembly。
