# 按使用场景下载 VibeOne

[English](distribution.md) · [下载原型](distribution.html) · [兼容旧链接](distribution.html?legacy) · [构建](../../guides/chat-build.zh-CN.md) · [单一产品](../../adr/0006-one-workspace.zh-CN.md)

## 下载前

在 Release 首屏只突出一个 Mac 操作。先展示平台和打开方法，再列出 Linux、交付工具与校验入口。将服务器接入、授权范围和源代码放进可键盘展开的说明。使用 GitHub 原生 Markdown、标题、链接与折叠区，跟随系统明暗主题。窄屏依次阅读，每个入口说明用途。所有链接带版本，不请求账号或运行设备探测。没有制品时指向已有的稳定发布页。缺件、重复、校验异常或构建失败时停止整理发布包，保留已有下载。

旧版已发布的文件名、内容和标签保持不变。通过 [GitHub 的附件显示名](https://docs.github.com/en/rest/releases/assets#update-a-release-asset)标出用途。发布说明顶部直接链接推荐包，将其余入口按场景折叠。参考 [Orca 的发布页](https://github.com/stablyai/orca/releases)和 [Zed 的下载入口](https://zed.dev/download)优先提示平台。原型里的版本切换只用于演示。

## 解包后

- **Mac** 只分发 `VibeOne-macOS-arm64.dmg`。将最外层的 `VibeOne.app` 拖入「应用程序」。保留原四横条、应用标识、独立 Rust Host、SQLite、官方 SDK 和每次授权。可选的 `VibeOne Connect` 文件夹提供三项操作。在连接已有服务时只向已有的独立客户端传入服务来源，拒绝含路径、凭据或查询参数的地址，远端必须 HTTPS。取消或失败时不启动本机服务。本机网页沿用两个现有启动器及其临时或明确保留模式。它们共用同一个独立客户端，保留独立执行节点的要求。独立客户端没有桌面 SDK 或本机授权。本机应用与本机网页不可同时占用同一端口。
- **Linux** 只分发 `VibeOne-Linux-x64.tar.gz`。解开一层即可选择 `local/` 的 Rust 和 SQLite 本机网页或 `server/` 的 Go 和 PostgreSQL 服务。另有命令行、可选执行节点源码和候选插件。保持服务的插件目录为空，不安装依赖、不启用模型。每个目录可独立复制。
- **交付工具** 保留独立的 `VibeOne-delivery-kit.zip`、安装说明、离线示例和包内校验。运行桌面和聊天服务时不需要它。
- **校验** 只公开一份 `SHA256SUMS`，每个包对应一行。GitHub 自动生成的两种源码归档单独列出。CI 各自验收组件后汇集同一提交的三个已核验文件。普通 PR 和未升版提交只测试。沿用人工升版与发布。

## 验证

在 320、390 和 1080 像素的明暗界面验证首选操作、折叠区、Tab 与回车、长文件名和静态失败提示。以临时目录挂载只读镜像，核验两份独立应用的签名、标识与版本。验证服务地址处理、终端关闭、来源隔离和不继承凭据。核对 Linux 可执行权限与网页、插件目录、交付包源码编号和整套校验清单。不得接入真实账号、生产服务或用户数据库。
