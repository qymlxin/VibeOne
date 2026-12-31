# 构建与核验分发包

[English](chat-build.md) · [下载与升级](downloads.zh-CN.md) · [桌面端](../../clients/desktop/README.zh-CN.md) · [节点运维指南](../../deploy/chat/node-kit/README.zh-CN.md) · [迁移核对表](main-parity.zh-CN.md)

## 里程碑与流水线

日常迭代保持版本不变。[工作流](../../.github/workflows/chat.yml)在 PR、main 推送和手动检查时验证 Rust 与 Go Host、双副本 HTTPS、未打包的桌面客户端及可选交付工作台。测试构建不会上传分发包。下文的本地构建供开发和验收使用。

确认一个用户可感知的小里程碑并完成验收后，人工同步递增 `clients/desktop/package.json` 和同目录 `package-lock.json` 的稳定版本（含 `packages[""]`）。[版本检查](../../scripts/desktop-version.mjs)对比 PR 基线或本次推送前的 main 提交。版本不一致、回退或基线缺失会使检查失败。推送到 main 后确认版本递增且四项验证均通过，就会打包 Linux、macOS 和可选交付工具包，保留七天。根工作区版本、手动运行和标签不触发打包。不会自动升版、打标签或发布 Release。

### 重新构建未发布的里程碑

托管机器未分配时，重跑同一提交下的对应任务。若需修复打包代码，则单独提交包含修复、测试和文档的 PR，保持桌面版本不变。PR 验证通过后，在**合并提交**说明末尾空一行，单独写入 `Release-Retry: <里程碑完整提交号>`。将占位符替换为 main 上原升版提交的 40 位 SHA，明确重试该次发行。

流水线会核对 main 的第一父链，拒绝已有版本标签的重打包，限制与里程碑的差异只能涉及[打包、验证及说明文件](../../scripts/desktop-version.mjs)。可选交付工具包中的现有恢复命令 `delivery/scripts/claim-storage.ts` 和回归测试 `delivery/tests/claim-storage.test.ts` 若有修复，必须成对修改。可同步更新对应恢复指南和设计文档，其他交付代码不在允许范围内。只有父提交符合预期的 main 推送可走此流程。重新执行全部四项检查，再基于修正后的同一提交构建三个包。不得混用新旧产物，最终标签指向修复后的提交。普通 PR、未升版的常规推送及手动运行依旧只做检查。

## 交付工具

交付相关作业单独安装 `delivery/package-lock.json`。核对需求流转和部署、使用隔离 PostgreSQL 的 Go 服务、规划器、浏览器和插件生命周期。里程碑产物来自同一干净提交。按模块白名单制作[可选工具包](../../delivery/README.zh-CN.md)。核对源码归档的 Git 编号、校验和与离线安装向导，再压缩整个目录。保留 `VibeOne-delivery-kit.zip` 作为可选下载。对应的 `.sha256` 仅供 CI 汇总核验。内部源码与部署格式编号独立于桌面发行版本。桌面启动不捆绑交付服务、演示数据目录或凭据。

## macOS

在干净的 Apple Silicon Mac 上准备 Rust、Git、本机编译工具、npm 和 22.x 系列中不低于 22.22.2 的 Node.js。可选组件测试需要连接 npm 公共仓库，请留出本机 4331 端口。

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run desktop:prepare
(cd clients/desktop && npx playwright install chromium)
npm run desktop:personal
(cd clients/desktop/dist && shasum -a 256 -c VibeOne-personal-mac.zip.sha256 && shasum -a 256 -c VibeOne-manual-mac.zip.sha256)
node clients/desktop/verify-tools.mjs --packaged
node clients/desktop/verify-workbench.mjs --packaged --release-host
node clients/desktop/verify-workbench.mjs --packaged --manual-zip
npm --prefix clients/desktop run verify:personal -- --install
npm run package:mac
```

`VibeOne-personal-mac.zip` 和 `VibeOne-manual-mac.zip` 仅作为构建输入。前者含[本机应用](personal-desktop.zh-CN.md)、Rust Host、网页客户端、执行进程、官方 Codex SDK 和可选组件安装器。测试用临时用户目录检查临时签名、组件、权限隔离、检测、连接、草稿恢复、重启与端口冲突。`--install` 按锁文件安装并清理 Claude SDK，不发送模型输入。省略此选项可跳过组件下载。应用没有 Developer ID 或 Apple 公证。

后者包含一个独立客户端，由[连接工具](../../clients/desktop/distribution/README.zh-CN.md)的三个入口共用。仅连接已有服务时不启动 Rust 服务。本机网页模式支持[临时桌面存储](../design/chat/personal-launch.zh-CN.md)和[主动保留数据](../design/chat/personal-retain.zh-CN.md)。

在空输出路径生成 `dist/macos/VibeOne-macOS-arm64.dmg`。可用 `npm run package:mac -- --input clients/desktop/dist --output /path/to/new-directory` 指定路径。脚本先检查两个 ZIP 的校验文件，复制经验证的应用，在 APFS 上复用相同的框架数据。生成镜像后只读挂载，逐一核对文件内容、执行权限、架构、身份、版本与签名。仅将镜像和内部校验文件送入汇总步骤。

## Linux 与本机 Unix 验收

在目标 Mac 或 Linux 上使用干净的代码副本，准备 Node.js 22.18 以上、npm、Go、含 WebAssembly 目标的 Rust 和本机编译工具。

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run package:chat
```

从 `dist/chat` 下新生成的目录取包。也可用 `npm run package:chat -- --output /path/to/new-directory`。脚本检查文件、执行权限和插件目录，解包后用独立临时数据启动 Rust Host，核对健康检查和网页内容后退出。Linux x64 产物为 `VibeOne-Linux-x64.tar.gz`。Mac 上的命令生成 Darwin 原生测试归档，Mac 用户下载 DMG。

解压后的[双语指南](../../deploy/chat/unix/README.zh-CN.md)介绍本机、服务端、命令行、可选执行节点和候选插件。Go 服务默认使用空插件目录。[接入桥](../design/chat/intake-bridge.zh-CN.md)单独构建。完整性校验不代替依赖来源、分发条款、平台与签名核验。

## 汇总与发布

四项检查通过后，三个打包任务各自上传内部构件。汇总任务按这三个 ID 下载，保留各自目录。每个目录名形如 `internal-<macos|linux|delivery>-v<版本>-<完整提交号>-<尝试次数>`，只含指定的包和一个同名 `.sha256` 文件。同一提交上的独立重试可用不同尝试次数。重现汇总时，在相同提交下执行以下命令。

```sh
npm run package:release -- --input /path/to/inputs
cd dist/release
sha256sum -c SHA256SUMS
```

Mac 可改用 `shasum -a 256 -c SHA256SUMS`。只从最终的 `VibeOne-v<版本>-<完整提交号>-<尝试次数>` 构件取出四个文件，分别上传到对应标签的草稿。核对每个附件的名称、哈希和大小后再发布。不要上传 CI 的外层 ZIP 或内部校验文件。保留旧版标签和下载地址。参见[分发设计](../design/chat/distribution.zh-CN.md)。

## 双语发布说明

排版参考 [0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1)。标题使用版本标签，正文先列产品与版本、主要平台下载和英文跳转。分别写完整的**中文**和 **English** 分区。根据实际改动列出新增、优化及修复。两种语言都要提供相同的下载表、环境要求、升级与签名提示、校验方法以及对应版本指南，并说明哪些工具可选。结尾链接版本对比及成功构建。

附件标签简要写明平台、架构、双语用途和格式。退出登录后核对链接与两种语言的排版。修订说明时保留标签、二进制内容、附件编号、文件名与地址，不提前写入只在开发分支实现的变化。
