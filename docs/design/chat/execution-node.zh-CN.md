# 聊天执行节点

[English](execution-node.md) · [Host v1](host-v1.zh-CN.md) · [架构决策](../../adr/0004-chat-hosts.zh-CN.md) · [原版工作队列](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/workbench/src/state/execution.rs)

此处介绍独立管理的节点。[个人桌面版](personal-quickstart.zh-CN.md)使用相同 SDK 适配器和[临时桌面授权](desktop-grants.zh-CN.md)，不读取这里的环境配置，不开启写入或接收旧排队任务。

## 位置和职责

独立执行进程从 Rust 或 Go Host 上的一个项目领取一轮消息。Host 管理队列、授权、取消和会话记录。执行节点管理工作目录、SDK 凭据和私有会话文件。浏览器、桌面窗口和 App 插件均无法指定这些设置。关闭窗口不影响执行。节点离线时，新消息继续排队。该功能独立于交付服务，无页面变更。

使用 Node.js 22.18 及以上版本和仓库锁定的执行器依赖。运行 `node --experimental-strip-types apps/runner/chat/main.ts --check` 仅检查本地设置，不轮询也不启动 SDK。去掉 `--check` 后开始执行。真实任务可能产生供应商费用。

| 环境变量                              | 用途                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| `CHAT_ORIGIN`、`CHAT_PROJECT`         | 完整 HTTPS 来源或本机回环 HTTP 来源，以及项目编号                               |
| `CHAT_INSTANCE`、`CHAT_NODE`          | 稳定的机器名和单独的项目节点密钥。重启后保持机器名与私有状态目录不变。          |
| `CHAT_WORKSPACE`                      | 独立的绝对工作目录，不含凭据、链接或本机供应商配置。Codex 使用 Git 工作区       |
| `CHAT_STATE`                          | 与工作区分开的绝对私有目录，只允许节点账号访问。按敏感数据保护和备份 SDK 状态。 |
| `OPENAI_API_KEY`、`ANTHROPIC_API_KEY` | 至少设置一个。只上报已配置的引擎。不同用途使用不同密钥。                        |
| `CHAT_EDIT`                           | 默认只读。仅 `1` 授权编辑，对于该节点接受的全部项目任务生效。                   |

每个项目使用隔离的系统账号或容器、经检查的代码副本和受限出站网络，不挂载宿主凭据、数据库或高权限套接字。路径检查和 SDK 权限无法隔离进程可见的其他文件。通过服务管理器提供凭据，不写入工作目录、用户消息或命令行参数。

## 单轮执行

- 只向配置的 Host 轮询和回报，拒绝重定向。首次心跳确认租约后才启动模型。在流式输出和 SDK 静默期间持续发送有上限的累计回答与步骤。收到取消、节点关闭或租约失效时中断。回执失败不重新调用模型，过期租约由 Host 恢复。
- 使用 [Codex 的 startThread、resumeThread 和 runStreamed](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) 以及 [Claude Agent SDK 会话接口](https://platform.claude.com/docs/en/agent-sdk/sessions)和[流式消息](https://platform.claude.com/docs/en/agent-sdk/streaming-output)。将 SDK 私有目录绑定到来源、项目、实例、工作目录、编辑权限、会话、角色、引擎和上下文。没有上下文的新任务分配新目录。重置后保留原有私有文件，新会话不再使用。状态丢失或 SDK 返回的标识变化时报告 `context_error`，不静默重开、不切换供应商、不使用其他通信方式。
- 仅回传公开回答、令牌数量与简短固定的工具或计划摘要。不回传思考内容、工具原始参数与输出、凭据、供应商报错或 SDK 原始事件。[输入契约](operations.zh-CN.md)支持文本、显式选择的强度和最多两张规范化 JPEG。Codex 使用私有临时副本，Claude 使用官方图片块。
- 为各引擎单独构造环境。Codex 使用 SDK 沙箱，禁用网络和搜索，关闭交互式审批并[限制命令环境继承](https://developers.openai.com/codex/config-reference/)。Claude 只开放必要的内置文件工具并检查路径。不开启外部 MCP 服务、命令行桥接、模型插件或 CLI 回退。

离线验证使用可注入的 SDK 边界和临时目录。覆盖两个引擎的原会话续接、上下文变化或丢失、静默时取消、租约失败、输出上限、凭据隔离和停机。

## 配置与用户决定

使用[独立源码包](node-kit.zh-CN.md)或仓库副本。先运行 [`--doctor`](node-doctor.zh-CN.md) 离线检查环境格式和公开 SDK 导出，再用 `--check` 检查配置的工作目录与状态。两者都不能证明账号可用。[工作台指引](node-setup.zh-CN.md)只显示配置项名称、项目 ID、地址和固定命令。

- `CHAT_SESSION_ROOTS` 可将[会话绑定](session-roots.zh-CN.md)到已核对的目录。Electron 的本机目录选择无法更改该绑定。
- `CHAT_INTERACTIVE=1` 开启 [Claude 决策回调](decisions.zh-CN.md)。涉及文件修改还需 `CHAT_EDIT=1`。关闭交互时，显式开启编辑意味着运维对整个项目授权。若必须逐次审核，请关闭编辑。此处没有 Codex 交互审批路径。
- [官方适配器测试](../../../scripts/chat-node-contract.mjs)和[决策样例](../../../scripts/chat-prompts.mjs)使用合成会话，不需要供应商登录或真实请求。
