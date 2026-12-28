# 通过终端访问聊天 Host

[English](cli.md) · [命令与 HTTPS](portable-cli.zh-CN.md) · [Host v1](host-v1.zh-CN.md) · [早期 CLI](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/cli/src/main.rs)

独立的 Unix Rust 客户端 `vibeone-chat` 连接已运行的个人或服务端 Host。保留项目与会话查询、创建、历史和实时附着。权限、队列和执行状态由 Host 管理。客户端不会启动守护进程、执行工作区工具、加载模型 SDK 或把回复解释为命令。发送消息后，已连接的执行节点可能调用模型并产生费用。退出不会取消已经接收的任务。

## 使用方式

在仓库中执行 `cargo build --locked --manifest-path crates/chat-cli/Cargo.toml`，使用 `crates/chat-cli/target/debug` 下的程序。使用本机 HTTP 时，将 `CHAT_KEY_FILE` 设为个人 Host 的 `owner.key` 或其他用户密钥文件的绝对路径。使用权限 0700 的私有目录和权限 0600、无链接的本人普通文件。密钥不进入参数或命令历史。`CHAT_ORIGIN` 默认为 `http://127.0.0.1:4320`，HTTP 仅接受带显式端口的数字回环地址。使用 HTTPS 时，在 `CHAT_SERVER_FILE` 指定[服务器配置](portable-cli.zh-CN.md#传输与核对)，取消 `CHAT_KEY_FILE`。为该服务器另行配置 VibeOne 用户密钥。

```sh
vibeone-chat projects
vibeone-chat list VO
vibeone-chat lookup VO < query.txt
vibeone-chat new VO steward '检查发布内容'
vibeone-chat history VO "$SESSION"
vibeone-chat history VO "$SESSION" 41
vibeone-chat send VO "$SESSION" steward < draft.txt
vibeone-chat attach VO "$SESSION" steward
```

列表显示成员标识和会话成员。用 `new` 创建群聊时，以逗号分隔多个成员标识。历史可指定序号，读取该序号之前的消息。发送从标准输入读取有长度限制的 UTF-8 文本。普通 Host 写命令在提交前输出请求 UUID。若结果不确定，在原命令前加 `--retry UUID`，使用完全相同的命令和输入重试。不会自动重试。内容变更会产生冲突。

[历史检索](portable-cli.zh-CN.md#定位项目历史消息)通过标准输入读取查询词，输出可能包含匹配片段，请妥善保护。使用[待办与前台核对](portable-decisions.zh-CN.md)逐次处理单项工具请求。审批不接受 `--retry`、重定向或脚本答案。若投递结果不明，只能在同一次交互中手动确认重试。

用 `plugins list` 查看可用 App。独立的[离线发布命令](portable-apps.zh-CN.md)使用系统 OpenSSH 验签。发布会修改上架的网页资源，是否启用仍由各客户端单独决定。

附着时显示近期消息并轮询变化。省略成员时只读查看。指定会话成员后，在交互终端输入 `/send 消息` 发送，`/retry` 重试待确认请求，`/quit` 退出。普通文本和未知命令都不会提交任务。观察者只能读取。输出清理终端控制字符和文本方向控制符。

使用 [Hyper HTTP/1 客户端](https://hyper.rs/guides/1/client/basic/)直连 TCP 或已验证的 TLS，明确设置 Host 和 Origin、请求超时及响应大小限制。禁用代理、重定向、自动查找凭据和协议回退。通过无执行节点的临时 Host 与临时密钥验证输出清理、密钥权限、角色、非法标识、重复提交、历史和交互附着。
