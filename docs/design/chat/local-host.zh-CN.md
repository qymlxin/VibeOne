# 本地对话 Host

[English](local-host.md) · [Host v1](host-v1.zh-CN.md) · [架构决策](../../adr/0004-chat-hosts.zh-CN.md)

保留[原版项目角色](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/space.rs)与[持久消息队列](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/session.rs)。独立 Rust 可执行文件仅监听本机回环地址，提供聊天应用与接口。浏览器和桌面窗口可独立断开。本地数据库只保存对话相关数据，无需安装需求交付系统或配置模型密钥。普通 Host 在执行节点离线时仍可排队。[桌面模式](desktop-grants.zh-CN.md)下，专用应用仅授权执行进程处理所选项目的新消息，只有本次启动的客户端可连接和发送。缺少可用执行进程时新发送返回 HTTP 412。

使用单线程 Rust 运行时、[Axum HTTP](https://docs.rs/axum/latest/axum/serve/fn.serve.html) 和启用 [WAL](https://www.sqlite.org/wal.html) 的私有 SQLite 文件。写操作使用短时[立即事务](https://www.sqlite.org/lang_transaction.html)，将幂等回执、状态和队列变更一起提交。从各会话的队首选取最早的可执行消息，部分唯一索引限制每项目最多一份有效租约，随机租约只存摘要。租约过期后中断该轮并暂停，不自动重发。上下文绑定项目、会话、角色和稳定的执行节点标识。新节点不能继承旧节点的上下文。明确重置后清除绑定，保留文字历史。

静态服务只读取 CHAT_WEB 中允许的资源。访问对话前校验来源、Host、项目、角色与凭据类型。密钥独立生成，通过环境变量提供。用户视图、错误信息和日志不包含密钥、租约或 SDK 上下文标识。验证使用临时文件和模拟回执，覆盖并行提交、重试、翻页、取消、重启、过期、鉴权、文件隔离和恢复，全程不调用 SDK。

## 个人目录

在 macOS 或 Linux 上，选择位于项目代码和网页根目录之外的全新私人目录。下列命令在仓库根目录运行。使用浏览器入口前需先构建聊天网页。

```sh
cargo build --locked --manifest-path crates/local-host/Cargo.toml
host=crates/local-host/target/debug/vibeone-local
"$host" init "$HOME/VibeOne-private"
CHAT_WEB="$PWD/apps/web/chat/dist" "$host" serve "$HOME/VibeOne-private"
```

初始化创建权限为 `0700` 的新目录，父目录必须已存在。已有目录、文件和链接都会被拒绝。个人项目编号是 `VO`，唯一管理员为 `owner`。目录里包含 `host.json`、独立的浏览器登录凭据 `owner.key` 和执行节点凭据 `node.key`，三个文件权限均为 `0600`。终端不显示密钥。打开[本地工作台](http://127.0.0.1:4320/)，使用 `owner.key` 内的值登录。`node.key` 仅供独立配置的执行节点使用，启动 Host 不会自动启动执行节点。

服务在该目录中创建或打开 `chat.sqlite`。按 Ctrl+C 停止。用同一目录重新启动即可保留对话和排队消息。目录模式仅从本地文件读取配置、数据库和身份凭据。身份不符、密钥缺失、存在链接或权限过宽都会阻止启动。`CHAT_WEB` 指定静态资源目录，仅运行 API 时可省略。`CHAT_LISTEN` 指定回环监听地址，`CHAT_ORIGIN` 指定匹配的外部来源。不带参数时保留 Host v1 的环境模式，读取明确配置的 `CHAT_CONFIG`、`CHAT_DB` 和命名密钥。

请勿将个人目录放在代码仓库、同步盘或任何服务的静态文件目录中。整个目录都应妥善保密。使用[可选历史导入工具](history-import.zh-CN.md)前，应先停止 Host 并备份目标库。个人目录模式需要 Unix 文件权限，其他平台可采用显式环境配置并设置操作系统访问控制。

## 个人项目与读取隔离

所有者通过已认证的个人接口创建或归档[其他项目](personal-projects.zh-CN.md)，初始 VO 项目始终可用。每个项目有独立队列与节点密钥。[手动启动器](personal-launch.zh-CN.md)和[个人应用](personal-quickstart.zh-CN.md)共用私有历史目录，必须分开运行。[保留模式](personal-retain.zh-CN.md)只管理自己启动的 Host 进程。

Tokio 事件循环使用 `current_thread`，SQLite 保持单写连接。[历史检索](lookup.zh-CN.md)、汇总读取和[首页](overview.zh-CN.md)异步借用唯一的 WAL 只读连接，将阻塞操作移出事件循环，避免长读取占用写入路径。无剩余请求体且已结束数据流的 GET 有 64 个在途名额，其他请求另有 32 个。这是请求接纳上限，不代表数据库并行度或吞吐承诺。见 [48 路读取验证](load.zh-CN.md)。
