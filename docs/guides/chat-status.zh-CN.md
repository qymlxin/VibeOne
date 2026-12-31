# 聊天迁移现状

[English](chat-status.md) · [旧主线对照](main-parity.zh-CN.md) · [架构](../adr/0004-chat-hosts.zh-CN.md) · [打包](chat-build.zh-CN.md)

## 可以验证的路径

- 在[最小浏览器安装](../../README.zh-CN.md)中以 `npm start` 启动私有的 Rust Host。起草需求、新建对话、重启并确认历史。模型执行需单独配置。
- 在 0.5.0 的 Mac 本机应用中核对[项目草稿和保存前预览](../design/chat/local-coding.zh-CN.md)。[可选写入](../design/chat/personal-write.zh-CN.md)测试模拟系统选择，验证取消、启用、窗口标记、停用及重启。SDK 合成事件覆盖写入参数、越界拒绝、逐次确认和读写权限切换。下载版 0.4.0 的智能体仍然只读。
- [打开 Mac 应用](personal-desktop.zh-CN.md)选择本机或远程 Host。在 Apple Silicon Mac 执行 `npm --prefix clients/desktop run verify:personal` 验证实包和两个 SDK 的导入。覆盖复用本机端口的模拟远程服务、独立本机会话、写入撤权、两种网页模式与重启。不会运行真实 CLI 或请求模型，授权不包含旧队列消息。
- 启动 [Mac 本机网页入口](../design/chat/personal-launch.zh-CN.md)或单独运行 Rust Host。创建个人项目与会话，在另一浏览器登录同一 Host，可继续查看该项目的队列和历史。草稿、页签和摘录回跳只保留在当前窗口。[可选本机保留](../design/chat/personal-retain.zh-CN.md)不保存草稿和访问密钥。
- 用专用 PostgreSQL 库体验 [Go 服务](../../deploy/chat/README.zh-CN.md)。按项目授权用户，各副本配置保持一致。各 Agent 的上下文独立，项目成员仍可查看项目内会话。
- 可分别体验[工作台](../design/chat/continuity.zh-CN.md)、[12 个本机工具](../../clients/desktop/README.zh-CN.md)、[八个聊天插件](../design/chat/apps.zh-CN.md)、[命令行客户端](../design/chat/portable-cli.zh-CN.md)和[设备配对](../design/chat/devices.zh-CN.md)。空插件目录仍保留聊天、决策和队列。[旧记录](../design/chat/portable-library.zh-CN.md)请使用私有备份演练。
- 手动版和服务端另行配置[官方 SDK 执行节点](../design/chat/node-kit.zh-CN.md)。`--doctor` 离线核对输入格式和公开导出。`--check` 额外核对目录，可能创建私有状态。实际启动会处理此前的等待任务，先核对队列。每项目仅有一个活动租约。开启写权限后，授权用户提交的任务能修改该节点绑定的工作区。
- 在[需求空间](requirements.zh-CN.md)测试保存、刷新、只读访问、冲突、恢复、选择成员与导出。真实桌面重启需保留需求。分别验证 CSV 导入器、JSON 预演和独立工作台。
- 可将[核对后的选段](../design/chat/selection.zh-CN.md)导出到本机文件，再单独操作 [chat-intake](../design/chat/intake-bridge.zh-CN.md)。独立交付系统的收件箱需人工确认。聊天不依赖交付服务。

## 复核命令

| 命令                                                    | 验证内容                                                                                                                                 |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                         | 工作区类型检查、构建和测试，包含 SDK 导入边界。                                                                                          |
| `sh scripts/chat-check.sh`                              | Rust 格式、Clippy、测试，Go 竞态检查和插件离线语法核验。只能使用临时 PostgreSQL。                                                        |
| `npm run verify:chat`                                   | HTTP 契约、官方 SDK 替身、真实浏览器、本地 Rust 与两个 Go 副本。覆盖恢复、权限、撤销设备、插件目录、键盘和窄屏。                         |
| `npm run desktop:test`                                  | 桌面单测、临时文件与 Git 仓库、真实终端、隔离浏览器及 Rust 到 Electron 场景。原生授权与托盘使用替身。                                    |
| `npm run verify:chat:load -- --size 25000 --clients 48` | [读取实验](../design/chat/load.zh-CN.md)含预热共 2,688 次请求，回环直连全部成功。合成短消息已取消，与旧需求服务经过 Traefik 的负载不同。 |
| `npm run package:chat` 与 `npm run desktop:personal`    | [产物和实包验证](chat-build.zh-CN.md)。[聊天流水线](../../.github/workflows/chat.yml)还验证容器部署。                                    |

## 发布边界

本轮没有真实模型计费，没有导入登录态，也没有操作客户系统。两家供应商仍需使用独立授权凭证和限额测试项目，复核升级续接、写入策略、计费失败、中断和取消。禁止导入其他工具的登录状态或替换官方运行时。

二维码和窄屏在浏览器中验证。物理设备、企业网络、后台可靠性和原生手机包仍需单独验收。历史导入只在获授权的备份副本上复核。本机托盘标记可能漏掉两次刷新之间的短暂变化。

Mac 应用采用临时签名，尚无 Developer ID 签名、Apple 公证或自动更新。仅在里程碑版本递增且检查通过后运行分发打包。使用[独立交付模块](../../delivery/README.zh-CN.md)保留完整工单和运维。参见[产品范围](../adr/0006-one-workspace.zh-CN.md)。
