# 原生预览包

[English](chat-build.md) · [Host v1](../design/chat/host-v1.zh-CN.md) · [桌面端](../../clients/desktop/README.zh-CN.md)

准备好 macOS 桌面构建环境后，在仓库根目录运行 `npm run desktop:personal` 生成[合装预览包](../design/chat/personal-launch.zh-CN.md)。完整解压 ZIP，双击 Start.command 并保持终端开启。下面的独立 Host 包也可分别构建使用。

在目标 Unix 主机安装仓库依赖、带 wasm32-unknown-unknown 的 Rust 和 Go。在根目录运行 `npm run package:chat`。构建在 dist/chat 下新建目录，分别生成个人包、服务端包、独立工具包和 SHA-256 校验文件。打包空插件目录的全新 Web 构建，不附带任何示例数据库或密钥。[桌面打包](../../clients/desktop/README.zh-CN.md)独立进行。

把个人包解压到空目录。首次运行 `./vibeone-local init "$HOME/VibeOne-private"`。用 `CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"` 启动，打开[本地工作台](http://127.0.0.1:4320)，输入私有目录下 owner.key 的内容登录。重启继续使用同一目录。严禁把凭据放进 web。切换或关闭客户端时保持 Host 运行。

服务端包包含 chat-host 和 web。配置 CHAT_DATABASE_URL、CHAT_CONFIG、CHAT_LISTEN、CHAT_ORIGIN、配置引用的独立密钥环境变量及可选 CHAT_WEB 后运行 ./chat-host。参见[服务端示例](../../deploy/chat/README.zh-CN.md)。可选的执行节点单独安装。工具包包含[命令行接入端](../design/chat/cli.zh-CN.md) vibeone-chat、vibeone-history-import 和 chat-intake。请先预览再确认导入。

这些开发预览包用于内部评估。校验文件可发现传输差错。独立签名、适用平台的公证、原生依赖再分发审查、系统适配和生产数据验证仍需作为正式发行工作完成。
