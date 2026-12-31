# VibeOne · 本机编程与需求工作台

[English](README.md) · [Mac 上手](docs/guides/personal-desktop.zh-CN.md) · [文档](docs/README.zh-CN.md) · [架构](docs/adr/0006-one-workspace.zh-CN.md) · [开发记忆](MEMORY.zh-CN.md)

从一句需求开始。在本机项目里读代码、排查错误、让智能体修改代码，再用 Git 看差异、用终端跑测试。对话和队列保存在自己选择的 Host（负责管理会话的进程）上。模型执行和外部工具都需要单独启用。

![个人工作区的新项目起步页，包含开发草稿、快捷提示和新建对话入口](docs/images/personal-start.png)

## 在 Mac 上开始

**当前源码构建**的 [Mac 应用](docs/guides/personal-desktop.zh-CN.md)可以选择「本机运行」或「连接远程」，用 ⇧⌘K 随时切换。本机模式可以开启浏览器访问。应用保留两个官方 SDK，使用本机的 Codex 或 Claude Code。未检测到时可打开官方安装指南，装好点「重新检测」。

**已发布的 0.5.1（Apple Silicon）** 包含 Rust Host、桌面端与 Codex 官方运行时。下载 [DMG](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg) 和 [SHA-256 校验文件](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS)，[校验后](docs/guides/downloads.zh-CN.md)把 **VibeOne.app** 拖到「应用程序」。独立 Connect 文件夹的用法见 [0.5.1 指南](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.zh-CN.md)。此包采用临时签名，未经 Apple 公证。升级前退出应用，备份 `~/VibeOne-personal-v1`。

[Linux x64 本机使用或服务部署](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-Linux-x64.tar.gz) · [连接已有服务、浏览器与旧版升级](docs/guides/downloads.zh-CN.md)

**[0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1)** 可直接使用项目草稿、编辑器保存前预览、[按次授权修改代码](docs/design/chat/personal-write.zh-CN.md)和[需求空间](docs/guides/requirements.zh-CN.md)。

1. 打开「本机智能体」，核对项目和目录。Codex 由官方运行时使用可用的默认本机登录。Claude Code 需要本人的开发者 API Key。可以稍后设置。
2. 智能体默认只读。选取可信的独立 Git 工作副本后，勾选「本次允许修改代码」并在系统弹窗中确认。Codex 可以新增、修改、删除文件，不逐文件询问。Claude 的 Edit 和 Write 每次都要处理确认。先提交或备份，切换目录或权限后新建对话。
3. 写下目标，按 ⌘/Ctrl + Enter 核对新对话。点击发送后才入队。模型会收到输入和相关上下文，可能产生费用。停用或退出撤销授权，已经写入的改动留在磁盘。桌面文件、Git、终端等工具分别授权。

## 在浏览器中本机使用

准备 Node.js 22.18+、npm 10、rustup 和本机编译工具。在项目根目录运行以下命令。此路径无需安装模型 SDK、Go、PostgreSQL 或 Docker。

```sh
npm ci --workspace=@vibeone/web --include-workspace-root --ignore-scripts
rustup target add wasm32-unknown-unknown
npm start
```

打开 [127.0.0.1:4320](http://127.0.0.1:4320/)，在本机私下输入 `~/VibeOne-local-v1/owner.key` 中的访问密钥。不要粘贴到对话或发给其他人。Ctrl+C 停止，重新启动保留项目和历史。Mac 个人应用另用 `~/VibeOne-personal-v1`。两者不会自动同步。

- `npm run demo` 使用临时项目。更新网页源码后运行 `npm run build:chat`，再按需[重新装载插件](docs/design/chat/apps.zh-CN.md)。
- 浏览器可以管理对话、草稿和队列。模型执行另配[官方 SDK 节点](deploy/chat/node-kit/README.zh-CN.md)，启动前先检查旧队列。个人应用授权不会传给节点。

## 按需扩展

| 用途       | 实现                                                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本机开发   | [Rust + SQLite](docs/design/chat/local-host.zh-CN.md) 管理项目、队列和回执。Mac 用 [Electron](clients/desktop/README.zh-CN.md) 承载 [React](docs/design/chat/local-coding.zh-CN.md) 界面。浏览器和 [Rust CLI](docs/design/chat/cli.zh-CN.md) 也能接入。 |
| 需求与工具 | [八个可选聊天插件](docs/design/chat/apps.zh-CN.md)和[十二个桌面工具](clients/desktop/README.zh-CN.md)。只导出用户核对过的选段，使用独立的 [CloudEvents 对接工具](docs/design/chat/intake-bridge.zh-CN.md)。                                             |
| 智能体     | 隔离的 TypeScript 执行进程仅调用官方 Codex SDK 与 Claude Agent SDK。禁止提取凭据、共享账号、ACP、替换运行时或直连模型接口。                                                                                                                             |
| 跨端使用   | 可单独部署 [Go + PostgreSQL](deploy/chat/README.zh-CN.md)。不同接入端可访问同一 Host，也可[短时只读配对](docs/design/chat/devices.zh-CN.md)。尚无原生移动端。                                                                                           |

[验证范围](docs/guides/chat-status.zh-CN.md) · [旧版功能核对](docs/guides/main-parity.zh-CN.md) · [构建与 CI](docs/guides/chat-build.zh-CN.md)

VibeOne 不分版本。项目名下的「需求空间」可直接记录需求、设计、任务和评审结论，核对后起草对话或交接到工单收件箱。完整工单、正式审批、部署、网关和运维集中在[可选交付工具](delivery/README.zh-CN.md)。[下载交付工具包](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-delivery-kit.zip) · [校验文件](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) · [从需求到交付](docs/guides/requirements.zh-CN.md)。
