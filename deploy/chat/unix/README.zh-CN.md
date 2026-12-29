# VibeOne · 本机使用和服务部署

[English](README.md)

解压一次，按使用场景选一个目录。程序不会自动安装依赖、启动模型或导入数据。

## 在这台电脑上使用

进入 `local/`，用 Rust 服务和 SQLite 保存本机项目、需求和对话。首次使用时创建私有数据目录。

```sh
cd local
./vibeone-local init "$HOME/VibeOne-private"
```

之后在 `local/` 运行以下命令。升级前先停止旧服务并备份原数据目录。已有数据时沿用原路径，跳过初始化。

```sh
CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"
```

在本机浏览器打开 [VibeOne](http://127.0.0.1:4320/)，用 `~/VibeOne-private/owner.key` 中的密钥登录。请保密，别在网页中使用 `node.key`。在终端按 Ctrl+C 停止。随附的八个插件默认关闭。

## 为多个客户端提供服务

选择 `server/`。先按[服务指南](https://github.com/qymlxin/VibeOne/blob/main/docs/design/chat/server-host.zh-CN.md)准备 PostgreSQL、项目权限和 HTTPS，再由服务管理器设置 `CHAT_DATABASE_URL`、`CHAT_CONFIG`、`CHAT_LISTEN`、`CHAT_ORIGIN` 和策略引用的密钥。需要网页时，将 `CHAT_WEB` 设为 `server/web` 的绝对路径。在 `server/` 启动 `./chat-host`。服务端使用独立数据库，默认插件目录为空。

## 其他目录按需使用

- `agent/` 含独立的 AI 执行节点源码和安装锁文件。按目录内的 `README.zh-CN.md` 在隔离环境安装并检查。没有执行节点时 AI 请求会排队。启动后可能产生费用。
- `tools/` 提供终端客户端 `vibeone-chat` 和历史导入工具 `vibeone-history-import`。先在备份副本上验证导入。
- `plugins/apps/` 是候选插件目录。服务端启用前需[核对权限、签名和发布](https://github.com/qymlxin/VibeOne/blob/main/docs/design/chat/catalog-kit.zh-CN.md)。
