# 对照 main 检查桌面功能迁移

[English](main-parity.md) · [构建与测试](chat-build.zh-CN.md) · [架构决策](../adr/0004-chat-hosts.zh-CN.md)

**给合并评审人的建议**　本分支适合使用临时数据评估全新安装。现在直接替换旧版会导致部分用户失去原有工作流程。请保留原应用与原始数据。归档不会转移正在执行的任务，在桌面选取文件夹也不会授予 SDK 在该目录执行的权限。

本次评审检查到聊天分支的 `00193c08`。对照基线是 [`main` 的 `2820a8a`](https://github.com/qymlxin/VibeOne/tree/2820a8a)。本次核对了旧版 [React 入口](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/App.tsx)、[Electron 主进程](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts)、[守护进程路由](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/daemon/src/lib.rs)和[内核](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)，只在提案中出现的功能不计入基线。旧桌面端使用 v2 守护进程，同一版本还保留了较早的索引库。这两种旧格式都与新 [Host v1 协议](../design/chat/host-v1.zh-CN.md)有别。

## 聊天与执行

| main 的实际功能                                                                                                                                                  | 当前实现与证据                                                                                                                                                                                                                 | 现有差异                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Electron 连接或启动共享守护进程。[命令行客户端](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/cli/src/main.rs)可创建、接入会话。                        | [个人 Rust Host](../../crates/local-host) 和[团队 Go Host](../../services/chat)独立运行。关闭 Electron 或浏览器后队列仍然保留。两端复用同一 React 客户端。见[跨端测试](../../clients/desktop/verify.mjs)。                     | Host 需单独启动。旧交互式命令行、自动发现及重启守护进程尚未恢复。切换 Host 不会复制数据。                           |
| 创建项目、登记目录、单聊和群聊、管家、具名成员及预设。                                                                                                           | [工作台](../../apps/web/chat/workspace.tsx)和[表单](../../apps/web/chat/forms.tsx)支持首页、切换项目、角色、单聊与群聊、重命名、置顶、归档、恢复和显式重置。[头像偏好](../design/chat/avatar.zh-CN.md)按用户和项目保存在本地。 | Host 配置决定项目成员。缺少相应的项目管理、把已有会话提升为成员、预设、群成员与负责人动态变更、彻底删除会话等操作。 |
| 内核将群消息分发给被点名的成员，未点名时交给默认负责人。                                                                                                         | 每轮从最多八位成员中选择一位。人工审核的引用可加入另一位成员的草稿。[浏览器测试](../../scripts/chat-browser.mjs)验证仅插入草稿不会发送。                                                                                       | 不自动向多人分发。单聊对获授权的项目成员可见，不提供用户间私密通道。                                                |
| 守护进程通过 WebSocket 推送事件。支持排队、暂停、恢复、移除、清空、执行步骤、审批和补充输入表单。                                                                | [协议测试](../../scripts/chat-contract.mjs)覆盖回执、暂停、取消和租约过期。每个项目同时只有一个有效执行租约，每会话最多等待 20 轮。界面轮询部分答复和有长度限制的步骤摘要。                                                    | 缺少批量清空、完整事件回放、交互审批和结构化输入续接。同一项目中执行时间较长的轮次会延迟其他对话。                  |
| [输入框](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/chat/Composer.tsx)支持附件、粘贴图片、技能和 MCP 建议。全局搜索包含多类结果。 | [输入框](../../apps/web/chat/composer.tsx)支持点名、模板和编辑文本。[引用插件](../design/chat/references.zh-CN.md)可插入审核过的片段。聊天搜索覆盖标题及已加载消息。                                                           | 不上传二进制附件，不保存图片历史，也不自动发现本机技能或 MCP 服务。文件搜索独立提供。草稿只在当前标签页中保留。     |
| 审批与补充信息事件触发桌面通知。                                                                                                                                 | [可选提醒插件](../design/chat/notify.zh-CN.md)在打开的后台标签页观察执行状态从活跃变为空闲。[测试](../../tests/chat-notify.test.mjs)模拟权限处理。                                                                             | 取消或失败也会触发结束提醒。页面关闭后没有推送，也不提醒审批。后台限流可能使短任务无法被检测。                      |
| 手机配对、设备批准与撤销、诊断、插件检查及从本地或 Git 安装。                                                                                                    | 窄屏浏览器通过 Host 密钥连接。[受审插件](../design/chat/apps.zh-CN.md)来自预先部署的目录，支持在授权范围内启用、替换和释放。                                                                                                   | 缺少配对码流程、独立原生手机应用、同等诊断界面及任意仓库安装器。同源插件必须可信。                                  |

**明确不恢复的行为**　旧版配置管理器可探测 ACP 命令和兼容模型接口。新[执行节点](../design/chat/execution-node.zh-CN.md)仅使用 Codex 与 Claude Agent 官方 SDK。不恢复 ACP、其他模型传输、直接调用命令行作为 SDK 后备、提取供应商登录状态或绕过 SDK 实现审批。SDK 不支持的能力保持不可用。[节点协议测试](../../scripts/chat-node-contract.mjs)使用替身，无法证明真实供应商接入、计费或跨 SDK 版本续接已验证。

## 桌面工具与执行目录

旧版[上下文工作台](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/workspace-panel/ContextWorkbench.tsx)同时提供内置工具和第三方面板。可选的[工具版安装包](../design/chat/tools.zh-CN.md)在独立本地渲染进程中复用四个固定版本的插件源码。[打包后桌面验收](../../clients/desktop/verify-tools.mjs)使用临时仓库、真实终端与回环预览服务，目录选择和确认弹窗使用测试替身。基础桌面窗口和网页均不会因此获得读取本机文件系统的权限。

| 能力         | 当前范围                                                                                                                                                                                    | 需核验的限制                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 本机浏览     | [授权目录](../../clients/desktop/tools/roots.mjs)支持每项目最多 32 个互不嵌套的目录，每段对话记住一个选择。                                                                                 | 撤销授权不删除源文件。选择只影响本机工具。                                                                                |
| SDK 工作目录 | 节点管理 `CHAT_WORKSPACE`。可选的[会话目录映射](../design/chat/session-roots.zh-CN.md)在执行前将会话 ID 绑定到授权目录。                                                                    | 会话详情提供 ID，桌面选目录无法修改绑定。[测试](../../tests/chat-session-roots.test.ts)覆盖目录替换与重置后不得意外回退。 |
| 文件和产物   | [Rust 文件读取](../../crates/workspace-tools/src/files.rs)支持目录导航、文件名和正文搜索、最多 256 KiB 的文本预览。[产物保存](../../clients/desktop/tools/requests.mjs)按目录保留本机快照。 | main 还支持源码写入、富媒体文件预览和会话产物。本地副本可能截断，不由 Host 共享或备份。                                   |
| 变更         | [只读 Git](../../crates/workspace-tools/src/git.rs)支持分支、暂存区和工作区差异、二进制大小及最近 20 次提交。                                                                               | 仅支持独立仓库，暂不支持链接工作树、子模块、按轮次保存变更快照、撤销、源码编辑和启动外部编辑器。                          |
| 终端         | [PTY 桥接](../../clients/desktop/tools/pty.mjs)由可信用户操作触发真实本地 Shell，支持调整尺寸、输入、输出与清理。                                                                           | Shell 能离开选中的目录，脱离终端的进程可能继续运行。网页不提供终端，也不自动授权给 Agent。                                |
| 网页         | [隔离的 Chromium](../../clients/desktop/tools/browser.mjs)使用临时分区，阻止聊天来源、本机文件网址、权限、弹窗和下载。通过系统浏览器打开需要确认。                                          | 缺少旧版网页批注和持久登录。外部启动的确认流程用替身验证。                                                                |

## 备份与合并验收

1. 只在**备份**上识别来源。[桌面存储](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/store.rs)写入 `vibeone_v2.sqlite3`。[桌面 v2 导入](../design/chat/history-v2.zh-CN.md)仅接收独立空闲会话，要求起止事件能印证全部问答。须显式选择恢复后的引擎，历史引擎及作者仍标为未核验。另一套旧格式使用[索引版导入器](../design/chat/history-import.zh-CN.md)。群聊、运行中的任务、附件、工具数据、供应商状态及无法核验的记录应保留在原始备份中。
2. 用 [v2 样例](../../crates/history-import/tests/desktop.rs)和[索引版样例](../../crates/history-import/tests/import.rs)演练预览、确认过期、重复拒绝、回滚和重启。本地已用旧协议库序列化合成 v2 消息，确认重启后归档仍暂停且节点轮询无任务。面向用户迁移前还须在经授权的副本上复测。
3. 按[构建前置条件](chat-build.zh-CN.md)运行 `sh scripts/chat-check.sh`、`npm run typecheck`、`npm run verify:chat` 和 `npm run verify:chat:load`。核验个人与双副本 Host、拒绝未授权访问、重连、失效租约、无插件运行、停用和故障恢复。[读取延迟](../design/chat/load.zh-CN.md)只比较记录中的工作负载。
4. 在拟合并的提交上检查[聊天流水线](../../.github/workflows/chat.yml)，覆盖两种 macOS 包和容器试运行。用独立配置和全新数据验证各安装包，单列例外。本地结果不能证明远程 CI、签名、公证、升级安全或生产就绪状态。
