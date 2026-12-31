# 一个桌面应用，选择不同的 Host

[English](one-desktop.md) · [Host 协议](host-v1.zh-CN.md) · [本机写入授权](personal-write.zh-CN.md) · [分发](distribution.zh-CN.md)

## 范围

已发布的 [0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) 仍包含两个客户端。新构建的磁盘镜像只放 `VibeOne.app` 和「应用程序」链接，沿用原标识与四条品牌图形。保留可独立部署的客户端。新桌面构建的启动与原生运行包方案以本文为准，更新[快速启动](personal-quickstart.zh-CN.md)、[手动启动](personal-launch.zh-CN.md)和[本地保留](personal-retain.zh-CN.md)的相关选择。Rust 和 Go Host、仅用官方 SDK 的要求、权限与插件协议仍各自独立。

## 选择、使用和切换

初始化 Host 和检测命令前先显示可信的离线窗口。在 `prototype/one-desktop-entry` 分支用窄窗口对比了两个独立入口、分段选择和列表。选用 B 方案的分段控件，同时展示两个目标，保留一个主操作。沿用明暗主题、四条品牌图形、蓝色主按钮和键盘焦点环。本地优先。选择远程后显示地址输入框、登录提示与行内错误。只接受 HTTPS 服务地址与回环 HTTP，拒绝内嵌凭据、额外路径、查询、片段及无效端口。深度链接、启动参数、插件、远程页面及上次会话均不能指定目标。

本机选项里保留浏览器访问。支持普通网页模式和单独同意明文保存桌面偏好、随手记和看板的模式。每次保留都要重新输入 `KEEP`。提示回环地址和登录方式，不展示密钥。项目和对话仍在原本机数据目录。网页模式不带本机 SDK 授权。

从应用原生菜单或快捷键切换，并标明当前连接。取消时原窗口保持可用。切换前说明未保存的内容、终端关闭及授权撤销。一次只允许一项操作。停用执行节点并撤权，等待工具清理与已确认写入完成，保存获准保留的数据并关闭自己启动的 Host。释放旧窗口和会话，为所选 Host 创建独立窗口和新的非持久分区。处理迟到回调、冲突和失败，允许重试或重新选择。禁止静默连接到其他 Host。退出不能停止远程服务。

各模式的工具配置独立。远程聊天没有个人预加载、所有者请求头注入、本机智能体授权或本机数据库初始化。本地工具由用户在独立的工具面板操作。连接选择与权限保留在可信桌面进程中，插件不能修改。参考 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)、[内存会话](https://www.electronjs.org/docs/latest/api/session)与 [VS Code 连接流程](https://code.visualstudio.com/docs/remote/ssh)。

## 智能体可用性

保留两个原版 JavaScript SDK，移除平台 CLI 包、npm 和组件安装器。仅本机启用时，在各自适配器使用 [Codex SDK](https://developers.openai.com/codex/sdk/) 的 `codexPathOverride` 与 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) 的 `pathToClaudeCodeExecutable`。独立节点沿用原配置。桌面检测命令时不得执行命令，不能导入 Shell 配置、检查凭据或使用其他传输。选择时和使用前检查文件和真实目标，拒绝危险权限、项目内命令及意外替换。仅可信进程可以传入运行路径，禁止从会话或项目插件接收密钥与路径。

按命令独立显示已检测到或未安装。缺少时禁用该智能体，用户主动选择后才打开固定的 [Codex CLI](https://developers.openai.com/codex/cli/) 或 [Claude Code](https://code.claude.com/docs/en/setup) 官方安装页。提供重新检测与不启用 AI 继续使用的入口。不自动下载、不检查登录。Codex 登录交给官方程序。遵循 [Anthropic 要求](https://code.claude.com/docs/en/agent-sdk/overview)，Claude 使用仅本次有效的开发者密钥和隔离会话目录。禁止提取登录令牌、转发或共享订阅。不迁移凭据，也不静默删除旧安装。

## 验收

- 对离线选择器和本机智能体设置验证键盘、窄屏、两种主题、空状态、加载、取消和错误。选择连接不能授予代码写入权限。
- 使用临时可执行文件验证私有启动消息、SDK 实例化和执行节点取消。命令缺失或被替换时不能回退到内置运行包。另测独立节点原路径。
- 用新建的临时用户目录启动打包应用，验证首次远程、往返切换、端口占用、撤销写入与两种网页模式。检查数据与配置隔离、正常退出。验收不用真实账号，不请求模型。
- 只读挂载 DMG，核对根目录、包内文件、签名、架构与图标，确认不含智能体运行包。分别记录下载与解压大小。本轮不升版。

## 发布说明

参考 [Dimo Releases](https://github.com/DimoADE/Dimo/releases)，使用简洁版本标题、完整中英文分区、更新与修复内容和平台下载表。两种语言都写清安装、签名、校验和升级步骤。验证窄屏和下载入口，附件用途提供双语标签。保留原有标签、附件文件名、编号、链接与内容，只描述对应版本已交付的功能。
