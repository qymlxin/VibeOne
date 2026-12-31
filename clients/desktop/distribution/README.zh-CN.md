# VibeOne Connect · 0.5.1

下文仅适用于已发布的 [0.5.1 镜像](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1)。[当前单应用源码构建](../README.zh-CN.md)可直接在 VibeOne 内选择连接。

[English](README.md)

**只想在这台 Mac 上写代码或管理需求？** 把镜像最外层的 `VibeOne.app` 拖到「应用程序」再打开即可。无需安装这个文件夹。

需要下列功能时，把整个 `VibeOne Connect` 文件夹复制到自己的目录，再从副本中双击一个入口。请保留 `runtime` 目录的原名和位置，里面的程序由入口自动调用。

| 你要做什么                       | 双击哪个文件                            |
| -------------------------------- | --------------------------------------- |
| 连接已部署的 VibeOne 服务        | `Connect to Server.command`             |
| 同时用桌面和浏览器访问本机数据   | `Start Local Web.command`               |
| 在本机保留桌面偏好、随手记和看板 | `Start Local Web and Keep Data.command` |

**连接已有服务** 时只输入服务地址，例如 `https://vibeone.example.org`。仅本机回环地址可使用 HTTP。不要输入路径或密钥，直接回车取消。桌面打开后再登录。这个入口不会启动本机服务，也不使用主应用的模型授权。

**本机网页** 模式先退出主应用，两个入口一次只开一个。浏览器访问 `http://127.0.0.1:4331`，在登录页使用 `~/VibeOne-personal-v1/owner.key` 里的密钥。密钥只供本人使用。两个入口都会保留本机项目和对话，升级前请备份 `~/VibeOne-personal-v1`。

- 默认模式的桌面偏好、随手记和看板仅本次有效。关闭桌面后可继续用浏览器，在终端按 Control+C 停止服务。
- 选择保留时，每次输入 `KEEP` 确认。正常退出桌面会停止服务，并将上述三项以明文保存到 `~/VibeOne-personal-v1/desktop-local-data.json`。不要记录密钥。

这些可选入口使用独立客户端。需要 AI 回复时，请为目标服务另配[执行节点](https://github.com/qymlxin/VibeOne/blob/main/deploy/chat/node-kit/README.zh-CN.md)。本机直接使用 AI 编程请打开镜像最外层的应用。
