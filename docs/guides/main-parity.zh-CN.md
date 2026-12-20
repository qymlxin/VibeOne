# 对照 main 检查桌面功能迁移

[English](main-parity.md) · [构建与测试](chat-build.zh-CN.md) · [架构决策](../adr/0004-chat-hosts.zh-CN.md)

**请使用独立配置和临时数据评估，保留原版应用与备份。** 对照基线为 [`main` 的 `2820a8a`](https://github.com/qymlxin/VibeOne/tree/2820a8a)，包括[桌面端](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/App.tsx)、[守护进程](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/daemon/src/lib.rs)和[内核](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)。现有工作流和存储格式仍有差异。

## 接入与会话

[Host v1](../design/chat/host-v1.zh-CN.md) 由个人 Rust Host 或团队 Go Host 提供相同的 React 工作台。[macOS 个人包](../design/chat/personal-launch.zh-CN.md)可同时启动两个进程。其他接入端需单独启动 Host。浏览器与 Electron 共享该 Host 的历史和队列。关闭客户端后已接收的任务仍由 Host 管理。切换 Host 不会复制数据。

| 范围                                       | 当前能力                                                                                                                                                                                                       | 相对 main 的差异                                                                                                                   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 桌面入口                                   | 在仓库根目录执行 `npm run desktop:prepare`，再用 `CHAT_ORIGIN=http://127.0.0.1:4320 npm run desktop` 启动工具版。[启动与打包脚本](../../package.json)还包括 `desktop:dev`、`desktop:bundle`、`desktop:build`。 | 暂无自动发现和重启外部 Host 的控件。                                                                                               |
| [命令行](../design/chat/cli.zh-CN.md)      | 工具包包含 `vibeone-chat`，可列出项目和成员、创建会话、分页查看历史、发送、附着和用原请求 UUID 重试。交互发送需指定成员并输入 `/send`。                                                                        | 限 Unix、数字回环地址 HTTP 和私有用户密钥文件。附着通过轮询刷新。暂不支持远程 HTTPS、插件管理或审批命令。                          |
| 项目和会话                                 | 可切换项目、管理具名成员、创建单聊和群聊、重命名、置顶、归档、恢复和重置。[头像偏好](../design/chat/avatar.zh-CN.md)保存在本机。                                                                               | 项目和权限由 Host 配置。缺少同等项目管理、预设、把会话提升为成员及彻底删除功能。单聊仍对获授权的项目成员可见。                     |
| [会话成员](../design/chat/roster.zh-CN.md) | 两种 Host 均会核对原成员顺序，允许在空闲且未归档的会话调整 1–8 位成员。首位为默认接收者，保留成员的 SDK 上下文不变。                                                                                           | 有历史记录的成员无法移除，已取消的消息也计入历史。每轮只发给一位成员，可将审核过的引用加入草稿，暂不自动分发给多人。               |
| [队列](../design/chat/roster.zh-CN.md)     | 可暂停、恢复、单独取消，或核对消息总数后批量取消等待任务。清空队列保留历史、当前执行和暂停状态。                                                                                                               | 每个项目同时只有一个执行租约，每个会话最多等待 20 轮。通过轮询显示部分回答和限长步骤。缺少完整事件回放、交互审批及结构化补充输入。 |
| 输入与通知                                 | 支持文本、模板、经审核的[引用片段](../design/chat/references.zh-CN.md)、标题与已加载消息搜索。[提醒插件](../design/chat/notify.zh-CN.md)在打开的后台标签页观察执行转为空闲。                                   | 暂无二进制附件或粘贴图片历史、本机技能和 MCP 发现、关闭页面后的推送或审批提醒。取消和失败也可能触发提醒。                          |
| 设备和插件                                 | 支持窄屏浏览器和[预先上架的插件目录](../design/chat/apps.zh-CN.md)，可按范围启用和释放。                                                                                                                       | 缺少手机配对和撤销设备流程、原生手机客户端、同等诊断功能及任意 Git 仓库安装器。同源插件必须可信。                                  |

## 本机工具和执行目录

[工具版桌面](../design/chat/tools.zh-CN.md)在独立的本机渲染进程中复用四个固定版本的插件源码，并增加单独启用的编辑器。基础桌面和浏览器均没有原生工具桥接。

- [目录管理](../../clients/desktop/tools/roots.mjs)支持每项目最多 32 个互不嵌套的目录，每个会话记住一个选择。仅运维人员配置 `CHAT_WORKSPACE` 与可选[会话目录映射](../design/chat/session-roots.zh-CN.md)。切换桌面目录不会向 SDK 授权。
- 文件插件支持浏览、文本搜索和预览。[已保存的快照](../design/chat/artifacts.zh-CN.md)在展开时按条读取正文，每目录最多 50 份，每份最多 256 KiB。可单独删除副本，也可在解除目录关联时明确保留。本机明文副本可能截断，Host 不同步或备份。仍缺富媒体预览和会话共享产物。
- [编辑器](../design/chat/edit.zh-CN.md)对符合条件且不超过 256 KiB 的已有 UTF-8 文件逐次确认保存，并比对原始字节。冲突时保留草稿供核对。暂不支持新建、删除或强制覆盖。忽略锁的外部程序仍可能在最终重命名时并发写入。
- [Git](../../crates/workspace-tools/src/git.rs) 显示独立仓库的暂存区和工作区差异、二进制大小与最近 20 次提交。暂不支持链接工作树、子模块、每轮变更快照、撤销和启动外部编辑器。
- [终端](../../clients/desktop/tools/pty.mjs)需用户操作触发。本机 Shell 能离开选中目录，脱离终端的进程可能继续运行。[Chromium 预览](../../clients/desktop/tools/browser.mjs)使用临时分区，不保留登录，也没有网页批注。
- [执行节点](../design/chat/execution-node.zh-CN.md)只使用官方 Codex 和 Claude Agent SDK。排除 ACP、其他传输、提取登录状态和命令行后备调用。[离线检查](../../scripts/chat-node-contract.mjs)使用替身。实际供应商访问、计费和跨 SDK 版本续接仍需另行验证。

## 迁移与发布核验

1. 只在备份上操作。[桌面 v2 导入](../design/chat/history-v2.zh-CN.md)仅接收 `vibeone_v2.sqlite3` 中有匹配起止事件的完整、独立、空闲会话。须明确选择后续引擎，历史作者和引擎仍标为未核验。另一套格式使用[索引版导入器](../design/chat/history-import.zh-CN.md)。[群聊记录](../design/chat/group-archive.zh-CN.md)可单独核验并导出 JSON 归档，不能导入 Host 或续接。群聊原始数据、执行中的任务、附件、工具数据、供应商状态及无法核验的记录保留在原始备份中。
2. 先用 [v2 样例](../../crates/history-import/tests/desktop.rs)和[索引版样例](../../crates/history-import/tests/import.rs)演练预览、确认过期、重复拒绝、回滚和重启，再用获授权的副本复测。
3. 运行 `sh scripts/chat-check.sh`、`npm run typecheck`、`npm run verify:chat`、`npm run verify:chat:load` 和 `npm run desktop:test`。[桌面检查](../../clients/desktop/verify-workbench.mjs)使用临时 Host，原生弹窗使用测试替身。[延迟数据](../design/chat/load.zh-CN.md)仅适用于记录的工作负载。
4. 对拟合并的提交核验[聊天流水线](../../.github/workflows/chat.yml)、两种 macOS 包和容器试运行。上线前另行验证签名、公证、升级和恢复。
