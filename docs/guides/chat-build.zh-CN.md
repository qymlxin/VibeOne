# 构建与核验原生预览包

[English](chat-build.md) · [桌面端](../../clients/desktop/README.zh-CN.md) · [节点运维指南](../../deploy/chat/node-kit/README.zh-CN.md) · [迁移核对表](main-parity.zh-CN.md)

## macOS

在 Mac 上准备根目录依赖和 Rust `wasm32-unknown-unknown` 目标。首次执行 `npm run desktop:prepare`，每次构建执行 `npm run desktop:personal`。核验 ZIP 后完整解压。

```sh
(cd clients/desktop/dist && shasum -a 256 -c VibeOne-personal-mac.zip.sha256)
node clients/desktop/verify-tools.mjs --packaged
node clients/desktop/verify-workbench.mjs --packaged --release-host
node clients/desktop/verify-workbench.mjs --packaged --personal-zip
```

选择 **Start.command** 可使用隔离的聊天窗口，Rust 会持久保留历史。保持终端打开。在本机私下打开 `~/VibeOne-personal-v1/owner.key` 输入访问密钥。只在私人 Mac 上使用 **Start-with-local-data.command** [保留指定本机数据](../design/chat/personal-retain.zh-CN.md)，正常退出桌面时一并停止此次启动的 Host。[流水线](../../.github/workflows/chat.yml)产出的独立工具版 ZIP 需要另行运行 Host 并显式指定 `CHAT_ORIGIN`。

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
| `tools`       | [Rust 命令行](../design/chat/cli.zh-CN.md)、[历史导入工具](../design/chat/history-v2.zh-CN.md)和 [Go 信息接入桥](../design/chat/intake-bridge.zh-CN.md)。在私有备份副本上演练导入。                                                                                        |
| `apps`        | 相同八个插件的[候选目录](../design/chat/catalog-kit.zh-CN.md)。在服务端使用前需独立审核范围、签名和发布。                                                                                                                                                                  |
| `node-source` | [执行节点源码](../design/chat/node-kit.zh-CN.md)、锁定的依赖清单和指南。单独在干净环境安装。执行 `node --experimental-strip-types chat/main.ts --doctor` 做静态检查。实际启动可能处理队列任务并产生费用。                                                                  |

包内无客户数据、访问密钥或 SDK 登录状态。校验和用于检查传输完整性。分发前仍需独立核对来源、依赖分发条款、平台支持、签名和公证。
