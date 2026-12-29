# 在 Mac 上第一次使用 VibeOne

[English](personal-desktop.md) · [下载 0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) · [构建与校验](chat-build.zh-CN.md) · [设计与原型](../design/chat/personal-quickstart.zh-CN.md)

适用于一人使用的 Apple Silicon Mac。将 [VibeOne-macOS-arm64.dmg](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg) 和 [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) 放在同一目录。安装包已包含桌面、个人 Rust Host（保存项目和对话的本机服务）、网页界面、Codex SDK 及其官方运行时。使用主应用无需部署服务器、安装 Node.js、配置节点或复制 VibeOne 访问密钥。

在下载目录核对文件。出现 `OK` 后打开 DMG，把最外层的 **VibeOne.app** 拖到「应用程序」，从那里打开。日常编程无需复制 `VibeOne Connect`。此预览使用临时签名，未使用 Developer ID，未经 Apple 公证，也不会自动更新。校验和只能检查下载内容。macOS 或组织策略可能阻止打开，请遵循 [Apple 安全提示](https://support.apple.com/en-us/102445)及设备管理要求。

```sh
grep -E '^[0-9a-f]{64}  VibeOne-macOS-arm64\.dmg$' SHA256SUMS | shasum -a 256 -c -
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-setup-dark.png">
  <img width="568" src="../images/personal-setup.png" alt="本机智能体窗口展示合成的安装检测结果、Codex 选项、Claude Code 设置、执行目录和启用按钮">
</picture>

## 开始一次对话

1. 确认「本机智能体」顶部的项目名称。默认使用专用空白目录，适合讨论方案。要阅读代码时，点「选取目录」，选择自己检查过的独立工作副本。
2. **Codex** 默认勾选。已在官方 Codex 中使用默认配置登录的用户可以直接点「启用并进入」。如需登录，请通过官方 Codex 完成，例如由本人在终端运行 `codex login`。VibeOne 只调用 [Codex SDK](https://developers.openai.com/codex/sdk/)，由[官方运行时](https://developers.openai.com/codex/noninteractive/)自行使用可用的本机认证。既有个人配置可能包含其他工具，请先审查。
3. 点「新建对话」，核对成员和引擎，确认创建。默认管家使用 Codex。发送前检查内容和目录，**发送会将输入交给对应厂商，可能产生费用**。启用只连接本机进程，不测试账号、额度或模型。未准备好时，选「稍后设置」或按 Esc，仍可整理成员、查看记录、编辑草稿。
4. 在输入区或设置里点击「本机智能体」可重新检测、查看状态或停用。停用会中断当前执行。每次仅授权一个项目，切换项目需要先停用，再在目标项目中启用。换目录后请新建对话。退出应用（⌘Q）停止本次 Host 与执行进程，下次打开需重新确认。

## 使用需求空间

即使选了「稍后设置」，仍可打开左侧的[需求空间](requirements.zh-CN.md)录入、拆解、评审和归档。已保存的项目需求随 Host 保留。需要工单、审批和运维时再单独启用交付工具。

## 允许本次修改代码

0.5.1 默认只读。升级前请退出应用，备份 `~/VibeOne-personal-v1`。旧包 0.4.0 不支持智能体写入。

1. 先提交或备份，确认工作副本内没有凭据或链接。打开「本机智能体」，选好智能体和可信的 Git 目录。专用空白目录始终只读。
2. 勾选「本次允许修改代码」，点「核对写入权限」。在系统对话框中检查项目、目录和引擎。取消或按 Esc 不会启用智能体。点击「允许本次修改」后，主窗口标题会显示「AI 可写」和项目标识。
3. 新建对话，输入目标。起步模板只会填写草稿。核对接收者，确认后发送。授权只覆盖本次启用后发给该项目下所选智能体的新消息。更换权限或目录时请新建对话，旧对话无法跨权限续接。
4. **Codex** 可新增、修改和删除文件，不会逐个文件确认。**Claude Code** 的 Edit 和 Write 分别在「待处理」里确认一次。核对相对路径和字节数，这里没有完整补丁。需要先审阅文本时保持只读，改用编辑器的「预览差异」并手动保存。
5. 点「停用智能体」或退出应用来撤销授权。已写入的内容不会自动恢复。打开授权过的 Git 工具检查暂存和未暂存的变更，按项目说明在终端运行测试。重新启用时默认只读。

详见[授权设计和限制](../design/chat/personal-write.zh-CN.md)。本机工具和智能体分别选择目录，核对变更时请指向同一份工作副本。

## 使用 Claude Code

「设置」→「联网安装组件」会在确认后从 npm 公共仓库安装锁定的官方 [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview) 及依赖，预留 1.5 GB 空间。可中途取消。安装成功后输入本人 Claude Console 开发者 API Key，只供本次启用使用。停用后可选择「移除组件」并确认，已安装的官方工具和对话保留。

[Anthropic 的第三方应用规则](https://code.claude.com/docs/en/legal-and-compliance)要求使用获准的开发者认证。VibeOne 不复用 Claude 订阅登录，不接受 OAuth 令牌。不要把密钥放在对话、截图、终端命令或项目文件里。聊天页和 Host 不接收这里填写的密钥。

只使用 Claude 时，取消勾选 Codex 后启用。首次点「新建对话」可选择角色预设，确认「创建并选择成员」，再核对对话。已有 Claude 成员时会优先选中。两个引擎同时启用时，请在「创建成员」选择 Claude Code，再将该成员加入对话。切换配置不会自动更改已有对话的接收者。

## 检测、数据与故障处理

- **已检测到** 仅表示发现可执行文件。应用在常见安装目录、命令搜索路径和有限的 NVM 版本目录中查找 `codex` 和 `claude`。不会启动发现的程序、读取厂商登录文件或探测账号。自定义目录可能无法发现，官方 SDK 仍按自身规则运行。
- **目录不可用** 时可点「恢复空白」。Codex 需要真实 `.git` 目录。请使用无密钥、无环境配置文件和链接的干净副本，避免含 `.env*`、`.codex`、`.claude` 或 `node_modules/.bin` 链接的目录。智能体执行与本机 Git、终端工具的授权分开。目录检查不能替代系统隔离。
- **启动失败** 时核对安装包和本机 `127.0.0.1:4331` 端口。退出其他 VibeOne 应用或本机网页服务 后再试。请保护 `~/VibeOne-personal-v1` 的私有权限，升级前在退出后备份。主应用与本机网页模式复用这里的项目和历史。界面草稿为临时数据。官方工具和本机执行目录还可能保留各自的会话数据。
- **发送不可用或执行失败** 时确认项目、成员引擎、网络、官方登录或开发者 Key 和额度。当前授权只处理启用后新发的消息。旧消息可能挡在队首，请核对并取消旧排队项，或新建对话。失败后手动决定是否重试。不要把旧队列交给手动节点，除非已核对所有待执行内容。

## 其他接入方式

个人应用忽略 `CHAT_*`、从终端继承的厂商密钥及自定义程序路径，不开放浏览器登录、设备配对或外部执行节点。个人授权不会交给服务端。

先把镜像内整个 [VibeOne Connect](../../clients/desktop/distribution/README.zh-CN.md) 文件夹复制到自己的目录。保留里面的 `runtime`，从副本中选择入口。

- 使用本机浏览器时，先退出主应用，再打开 `Start Local Web.command`。如需同时保留桌面偏好、随手记和看板，选 `Start Local Web and Keep Data.command`。参见[本机网页](../design/chat/personal-launch.zh-CN.md)。
- 连接已有服务时，打开 `Connect to Server.command`，输入 HTTPS 服务地址。只启动客户端，页面打开后再登录。[Go 服务](../../deploy/chat/README.zh-CN.md)使用[独立节点配置](../../deploy/chat/node-kit/README.zh-CN.md)，不继承本机授权。
- 从旧版升级或在 Linux 上使用，请看[按用途下载](downloads.zh-CN.md)。

自动验证覆盖只读挂载镜像、应用签名、隔离启动、组件安装与移除、节点注册和 SDK 替身。真实账号、额度和付费推理需在各自授权环境内确认。
