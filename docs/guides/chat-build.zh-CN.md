# 构建与核验原生预览包

[English](chat-build.md) · [桌面端](../../clients/desktop/README.zh-CN.md) · [节点运维指南](../../deploy/chat/node-kit/README.zh-CN.md) · [迁移核对表](main-parity.zh-CN.md)

## 里程碑与流水线

日常迭代保持版本不变。[工作流](../../.github/workflows/chat.yml)在 PR、main 推送和手动检查时验证 Rust 与 Go Host、双副本 HTTPS、未打包的桌面客户端及可选交付工作台。测试构建不会上传分发包。下文的本地构建供开发和验收使用。

确认一个用户可感知的小里程碑并完成验收后，人工同步递增 `clients/desktop/package.json` 和同目录 `package-lock.json` 的稳定版本（含 `packages[""]`）。[版本检查](../../scripts/desktop-version.mjs)对比 PR 基线或本次推送前的 main 提交。版本不一致、回退或基线缺失会使检查失败。只有推送到 main 后确认版本递增且四项验证均通过，才会打包 Linux、macOS 和可选交付工具包，保留七天。根工作区版本、手动运行和标签不触发打包。不会自动升版、打标签或发布 Release。

## 交付工具

交付相关作业单独安装 `delivery/package-lock.json`。核对需求流转和部署、使用隔离 PostgreSQL 的 Go 服务、规划器、浏览器和插件生命周期。里程碑产物来自同一干净提交。按模块白名单制作[可选工具包](../../delivery/README.zh-CN.md)。核对源码归档的 Git 编号、校验和与离线安装向导，再压缩整个目录。`VibeOne-delivery-kit.zip` 和对应的 `.sha256` 随主应用发布。内部源码与部署格式编号独立于桌面发行版本。桌面启动不捆绑交付服务、演示数据目录或凭据。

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
```

**VibeOne-personal-mac.zip** 中的[个人应用](personal-desktop.zh-CN.md)包含 Rust Host、网页端、本机执行进程、官方 Codex SDK 和可选组件安装程序。测试使用临时用户目录解压，检查临时签名、SDK 清单与隔离，验证检测、连接、草稿恢复、重启和端口冲突。`--install` 会从锁定的 npm 依赖集合真实安装 Claude SDK 并将其移除，不会提交模型输入。省略参数可以跳过下载。应用没有 Developer ID 签名或 Apple 公证。

需要独立浏览器时解压 **VibeOne-manual-mac.zip** 并选择 [Start.command](../design/chat/personal-launch.zh-CN.md)。保持终端打开，在本机私下打开 `~/VibeOne-personal-v1/owner.key` 输入访问密钥。仅在私人 Mac 使用 **Start-with-local-data.command** [保留指定本机数据](../design/chat/personal-retain.zh-CN.md)，正常退出会停止本次启动的 Host。[流水线](../../.github/workflows/chat.yml)另行打包 **VibeOne-workspace-mac.zip**，连接独立管理的 Host 时需要显式指定 `CHAT_ORIGIN`。

## 独立 Unix 包

在目标 Mac 或 Linux 上使用干净的代码副本，准备 Node.js 22.18 以上、npm、Go、含 WebAssembly 目标的 Rust 和本机编译工具。

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run package:chat
```

进入终端新输出的 `dist/chat` 子目录。macOS 执行 `shasum -a 256 -c SHA256SUMS`，Linux 执行 `sha256sum -c SHA256SUMS`。每份归档各自解压到空目录。五个包的文件名均以 `vibeone-` 开头，末尾有平台标识。

| 包            | 内容与首次使用                                                                                                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `personal`    | [Rust Host](../design/chat/local-host.zh-CN.md)、网页端和八个未启用插件。首次执行 `./vibeone-local init "$HOME/VibeOne-private"`。通过 `CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"` 启动。只用 `owner.key` 登录[回环地址](http://127.0.0.1:4320/)。 |
| `server`      | [Go Host](../design/chat/server-host.zh-CN.md)和空插件目录。配置 `CHAT_DATABASE_URL`、`CHAT_CONFIG`、`CHAT_LISTEN`、`CHAT_ORIGIN` 和引用的密钥。设置 `CHAT_WEB` 可托管网页端，省略时只提供接口。参见[部署示例](../../deploy/chat/README.zh-CN.md)。                        |
| `tools`       | [Rust 命令行](../design/chat/cli.zh-CN.md)、[历史导入工具](../design/chat/history-v2.zh-CN.md)。单独构建可选的 [Go 信息接入桥](../design/chat/intake-bridge.zh-CN.md)。在私有备份副本上演练导入。                                                                                        |
| `apps`        | 相同八个插件的[候选目录](../design/chat/catalog-kit.zh-CN.md)。在服务端使用前需独立审核范围、签名和发布。                                                                                                                                                                  |
| `node-source` | [执行节点源码](../design/chat/node-kit.zh-CN.md)、锁定的依赖清单和指南。单独在干净环境安装。执行 `node --experimental-strip-types chat/main.ts --doctor` 做静态检查。实际启动可能处理队列任务并产生费用。                                                                  |

包内无客户数据、访问密钥或 SDK 登录状态。校验和用于检查传输完整性。分发前仍需独立核对来源、依赖分发条款、平台支持、签名和公证。
