# 本地对话 Host

[English](local-host.md) · [Host v1](host-v1.zh-CN.md) · [架构决策](../../adr/0004-chat-hosts.zh-CN.md)

保留[原版项目角色](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/space.rs)与[持久消息队列](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/session.rs)。独立 Rust 可执行文件仅监听本机回环地址，提供聊天应用与接口。浏览器和桌面窗口可独立断开。本地数据库只保存对话相关数据，无需安装需求交付系统或配置模型密钥。执行节点离线时仍可排队发送消息。

使用单线程 Rust 运行时、[Axum HTTP](https://docs.rs/axum/latest/axum/serve/fn.serve.html) 和启用 [WAL](https://www.sqlite.org/wal.html) 的私有 SQLite 文件。写操作使用短时[立即事务](https://www.sqlite.org/lang_transaction.html)，将幂等回执、状态和队列变更一起提交。从各会话的队首选取最早的可执行消息，部分唯一索引限制每项目最多一份有效租约，随机租约只存摘要。租约过期后中断该轮并暂停，不自动重发。上下文绑定项目、会话、角色和稳定的执行节点标识。新节点不能继承旧节点的上下文。明确重置后清除绑定，保留文字历史。

静态服务只读取 CHAT_WEB 中允许的资源。访问对话前校验来源、Host、项目、角色与凭据类型。密钥独立生成，通过环境变量提供。用户视图、错误信息和日志不包含密钥、租约或 SDK 上下文标识。验证使用临时文件和模拟回执，覆盖并行提交、重试、翻页、取消、重启、过期、鉴权、文件隔离和恢复，全程不调用 SDK。
