# 按使用场景下载 VibeOne

[English](distribution.md) · [下载原型](distribution.html) · [兼容旧链接](distribution.html?legacy) · [构建](../../guides/chat-build.zh-CN.md) · [单一产品](../../adr/0006-one-workspace.zh-CN.md)

## 下载前

在 Release 首屏只突出一个 Mac 操作。先展示平台和打开方法，再列出 Linux、交付工具与校验入口。将服务器接入、授权范围和源代码放进可键盘展开的说明。使用 GitHub 原生 Markdown、标题、链接与折叠区，跟随系统明暗主题。窄屏依次阅读，每个入口说明用途。所有链接带版本，不请求账号或运行设备探测。没有制品时指向已有的稳定发布页。缺件、重复、校验异常或构建失败时停止整理发布包，保留已有下载。

旧版已发布的文件名、内容和标签保持不变。通过 [GitHub 的附件显示名](https://docs.github.com/en/rest/releases/assets#update-a-release-asset)标出用途。发布说明顶部直接链接推荐包，将其余入口按场景折叠。参考 [Orca 的发布页](https://github.com/stablyai/orca/releases)和 [Zed 的下载入口](https://zed.dev/download)优先提示平台。原型里的版本切换只用于演示。

## 解包后

- **Mac** 分发 `VibeOne-macOS-arm64.dmg`。[主应用](one-desktop.zh-CN.md)统一管理本机、浏览器和远程接入。保留应用标识、品牌图形、Rust Host、SQLite、官方 SDK 与按次授权。新镜像不包含平台 CLI、包管理器、单独连接文件夹或启动脚本。旧 [0.5.1 文件](../../guides/downloads.zh-CN.md)仍保留最初原型中的独立 Connect 文件夹。
- **Linux** 只分发 `VibeOne-Linux-x64.tar.gz`。解开一层即可选择 `local/` 的 Rust 和 SQLite 本机网页或 `server/` 的 Go 和 PostgreSQL 服务。另有命令行、可选执行节点源码和候选插件。保持服务的插件目录为空，不安装依赖、不启用模型。每个目录可独立复制。
- **交付工具** 保留独立的 `VibeOne-delivery-kit.zip`、安装说明、离线示例和包内校验。运行桌面和聊天服务时不需要它。
- **校验** 只公开一份 `SHA256SUMS`，每个包对应一行。GitHub 自动生成的两种源码归档单独列出。CI 各自验收组件后汇集同一提交的三个已核验文件。普通 PR 和未升版提交只测试。沿用人工升版与发布。

## 验证

在 320、390 和 1080 像素下核对两种主题、键盘、展开项、长文件名与失败状态。只读重挂单应用镜像，核对可见条目、架构、签名、身份、版本与文件清单，确保未携带安装器或平台运行包。验证切换、撤权、终端清理与配置隔离。单独核对 Linux 构建和目录、交付工具版本与汇总校验文件。使用临时目录，禁止接入真实账号或请求模型。

## 修复尚未发布的里程碑

0.5.1 首次构建在镜像最后核验时发现，[Apple 的 lipo 实现](https://github.com/apple-oss-distributions/cctools/blob/main/misc/lipo.c)会将 `-verify_arch` 后的所有参数都视为架构名。先传入程序路径，再指定待核验的架构。在桌面 PR 测试中用真实 arm64 程序执行相同命令，最终还要验证镜像中两个已签名的应用。缺失对应架构时仍须失败。

打包故障需新代码修复时，维护者可在合并到 main 的提交说明末尾标记 `Release-Retry: <里程碑完整提交号>`。核对原提交位于 main 第一父链且确实升版，桌面版本未变，对应版本标签不存在，修复范围仅限打包、验证或文档。普通提交、手工触发、标签及 PR 均不能启动此路径。重新执行全部四项检查，在同一新提交上重建所有组件，沿用尚未发布的版本。所有已发布标签保持原样。托管机器不足时直接重跑原提交上的任务。

第二次构建发现可选工具包的重复恢复存在竞态。尚未发布的构建可同时纳入现有[卷恢复命令](../../../delivery/scripts/claim-storage.ts)及其[回归测试](../../../delivery/tests/claim-storage.test.ts)的修复，两者必须都是原有文件的修改。仍须包含打包修复、显式重试标记、未打标签的原版本并通过全部检查。应用、Host、SDK、业务流程及其他运维命令不在本次修复范围内。重新核对包内源码提交与所有归档摘要。
