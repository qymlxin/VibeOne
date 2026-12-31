# 下载 VibeOne 0.5.1

[English](downloads.md) · [发行说明](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) · [上一版 0.5.0](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.0)

> 本页介绍公开发布的 0.5.1 文件。若启动时看到连接选择器，请按[当前源码指南](personal-desktop.zh-CN.md)操作，三个入口都在主应用里。

## 在 Mac 上编程、聊天和管理需求

**[下载 Mac 安装包 · Apple Silicon](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg)**

只需一个 DMG。下载同版的 [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS)，在下载目录运行下方命令。看到 `OK` 后打开镜像，把最外层的 **VibeOne.app** 拖到「应用程序」并从那里打开。升级前退出旧应用并备份 `~/VibeOne-personal-v1`。应用使用临时签名，尚未通过 Apple 公证。请遵守设备安全策略。详情见[首次使用](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.zh-CN.md)。

```sh
grep -E '^[0-9a-f]{64}  VibeOne-macOS-arm64\.dmg$' SHA256SUMS | shasum -a 256 -c -
```

本机应用已包含 Rust 服务、需求空间、编辑器、终端、Git 和 Codex 官方 SDK。智能体默认只读，修改代码需明确授权。Claude Code 的官方 SDK 按需安装，需要自己的开发者密钥。

需要浏览器或已有服务时，完整复制镜像里的 **VibeOne Connect** 文件夹，保留其中的 `runtime`。从副本里选择一个入口。日常编程可以跳过整个文件夹。

| 目的                                                         | 打开的文件                              |
| ------------------------------------------------------------ | --------------------------------------- |
| 连接已有服务，输入 HTTPS 地址后登录                          | `Connect to Server.command`             |
| 同时用桌面和本机浏览器，保留项目与对话                       | `Start Local Web.command`               |
| 还要保留桌面偏好、随手记和看板，每次输入 `KEEP` 同意明文保存 | `Start Local Web and Keep Data.command` |

连接已有服务不会启动本机服务。本机浏览器模式与主应用共用项目和端口，切换前先退出。以上三个入口使用独立客户端。AI 回复需由目标服务配置执行节点。详见[连接工具](../../clients/desktop/distribution/README.zh-CN.md)。

## 在 Linux x64 上运行或部署

[下载 Linux 压缩包](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-Linux-x64.tar.gz) 和 [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS)。在空目录里校验，看到 `OK` 后解压。

```sh
grep -E '^[0-9a-f]{64}  VibeOne-Linux-x64\.tar\.gz$' SHA256SUMS | sha256sum -c -
tar -xzf VibeOne-Linux-x64.tar.gz
cd VibeOne-Linux-x64
```

单机使用选 `local/`，包含 Rust 和 SQLite。为多个客户端提供服务选 `server/`，需要 Go 服务和 PostgreSQL。`tools/` 放命令行与导入工具，`agent/` 放可选执行节点源码，`plugins/` 放待审核的插件。解压不会启动服务。参见[随包指南](../../deploy/chat/unix/README.zh-CN.md)。

## 增加工单、审批、部署和运维

只使用需求空间可以跳过。[下载可选交付工具包](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-delivery-kit.zip) 和 [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS)，在 Mac 上运行以下命令。Linux 请将 `shasum -a 256` 改为 `sha256sum`。核验后解压，打开 `install.html` 查看安装向导，或用 `preview.html` 体验离线样例。[从需求到交付](requirements.zh-CN.md)

```sh
grep -E '^[0-9a-f]{64}  VibeOne-delivery-kit\.zip$' SHA256SUMS | shasum -a 256 -c -
```

## 从 0.5.0 升级

旧下载和校验文件继续保留。旧 `personal` 是完整应用，`manual` 已包含独立桌面和本机 Rust 服务，`workspace` 仅连接已有服务。三个 ZIP 各自可用，无需配对安装。0.5.1 已将这三种用法收进同一个 DMG。Linux 的五个压缩包合成一个。交付工具仍可单独下载。两版校验文件不能混用。

`SHA256SUMS` 仅用来检查下载内容。GitHub 自动列出的两项 `Source code` 供自行构建使用。
