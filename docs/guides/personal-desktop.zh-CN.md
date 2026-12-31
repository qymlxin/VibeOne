# 在 Mac 上第一次使用 VibeOne

[English](personal-desktop.md) · [下载 0.5.1](downloads.zh-CN.md) · [构建与校验](chat-build.zh-CN.md) · [连接设计](../design/chat/one-desktop.zh-CN.md)

**先看启动画面。** 下载的 0.5.1 含独立的 VibeOne Connect 文件夹，请看[对应版本指南](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.zh-CN.md)。下文适用于**当前源码构建**，版本号仍为 0.5.1，启动时先显示连接选择。

## 打开工作区

适用于 Apple Silicon Mac。体验新构建前请退出旧应用，备份 `~/VibeOne-personal-v1`。用同次构建的校验文件核对镜像，打开后把 **VibeOne.app** 拖到「应用程序」并从那里启动。预览包使用临时签名，无 Developer ID、Apple 公证或自动更新。请遵循 [Apple 安全提示](https://support.apple.com/en-us/102445)和设备管理要求。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-entry-dark.png">
  <img width="512" src="../images/personal-entry.png" alt="可在本机运行，也可输入已有服务地址连接远程工作区">
</picture>

- **本机运行 → 在本机打开** 会启动私有 Rust Host（负责项目与会话的本机服务），直接进入本机工作区。无需输入 VibeOne 密钥、部署服务或安装开发工具即可浏览，也可以跳过智能体设置。
- **连接远程** 时只填可信的 HTTPS 服务地址，例如 `https://vibeone.example.com`。只有回环地址可用 HTTP。请去掉路径、口令、查询参数和片段，打开页面后再登录。[远程服务](../../deploy/chat/README.zh-CN.md)与[执行节点](../../deploy/chat/node-kit/README.zh-CN.md)由服务端独立管理。
- 想在这台 Mac 的浏览器使用时，勾选「**使用本机网页模式**」。通过「连接 → 在浏览器中打开」访问 `http://127.0.0.1:4331`，使用 `~/VibeOne-personal-v1/owner.key` 中的 VibeOne 访问密钥登录。请妥善保管密钥。此模式不启用桌面智能体，退出或切换时本机服务停止。输入 `KEEP` 前请先了解[本地保留范围](../design/chat/personal-retain.zh-CN.md)。

切换前先保存草稿。点「**连接 → 切换连接…**」（⇧⌘K）。取消会返回原窗口。确认切换会关闭终端、停止本机执行并撤销本次授权。新连接使用独立会话，已经写入的项目改动仍然保留。

## 设置本机智能体

点「安装指南」打开 [Codex CLI](https://developers.openai.com/codex/cli/) 或 [Claude Code](https://code.claude.com/docs/en/setup) 的官方说明。自行安装后点「重新检测」，展开「本机路径与登录说明」核对程序路径。VibeOne 只随包提供两个官方 JavaScript SDK，不下载智能体程序或 npm。若你选择通过 npm 安装 CLI，该命令本身需要兼容的 Node.js。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-setup-dark.png">
  <img width="568" src="../images/personal-setup.png" alt="本机智能体窗口展示合成的安装检测结果、Codex 选项、Claude Code 设置、执行目录和启用按钮">
</picture>

## 开始一次对话

1. 确认「本机智能体」顶部的项目名称。默认使用专用空白目录，适合讨论方案。要阅读代码时，点「选取目录」，选择自己检查过的独立工作副本。
2. 检测到 **Codex** 时默认勾选。请在官方程序中登录，例如在终端执行 `codex login`，核对自己的配置和已启用工具后点「启用并进入」。[Codex SDK](https://developers.openai.com/codex/sdk/) 会使用已安装的程序，由它处理可用的本机认证。
3. 点「新建对话」，核对成员和引擎，确认创建。默认管家使用 Codex。发送前检查内容和目录，**发送会将输入交给对应厂商，可能产生费用**。启用只连接本机进程，不测试账号、额度或模型。未准备好时，选「稍后设置」或按 Esc，仍可整理成员、查看记录、编辑草稿。
4. 在输入区或设置里点击「本机智能体」可重新检测、查看状态或停用。停用会中断当前执行。每次仅授权一个项目，切换项目需要先停用，再在目标项目中启用。换目录后请新建对话。退出应用（⌘Q）停止本次 Host 与执行进程，下次打开需重新确认。

## 使用需求空间

即使选了「稍后设置」，仍可打开左侧的[需求空间](requirements.zh-CN.md)录入、拆解、评审和归档。已保存的项目需求随 Host 保留。需要工单、审批和运维时再单独启用交付工具。

## 允许本次修改代码

每次启用都默认只读。旧版 0.4.0 不支持智能体写入。

1. 先提交或备份，确认工作副本内没有凭据或链接。打开「本机智能体」，选好智能体和可信的 Git 目录。专用空白目录始终只读。
2. 勾选「本次允许修改代码」，点「核对写入权限」。在系统对话框中检查项目、目录和引擎。取消或按 Esc 不会启用智能体。点击「允许本次修改」后，主窗口标题会显示「AI 可写」和项目标识。
3. 新建对话，输入目标。起步模板只会填写草稿。核对接收者，确认后发送。授权只覆盖本次启用后发给该项目下所选智能体的新消息。更换权限或目录时请新建对话，旧对话无法跨权限续接。
4. **Codex** 可新增、修改和删除文件，不会逐个文件确认。**Claude Code** 的 Edit 和 Write 分别在「待处理」里确认一次。核对相对路径和字节数，这里没有完整补丁。需要先审阅文本时保持只读，改用编辑器的「预览差异」并手动保存。
5. 点「停用智能体」或退出应用来撤销授权。已写入的内容不会自动恢复。打开授权过的 Git 工具检查暂存和未暂存的变更，按项目说明在终端运行测试。重新启用时默认只读。

详见[授权设计和限制](../design/chat/personal-write.zh-CN.md)。本机工具和智能体分别选择目录，核对变更时请指向同一份工作副本。

## 使用 Claude Code

检测到 Claude Code 后点「设置」，填写本人的 Claude Console 开发者 API Key。[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) 使用检测到的本机程序和隔离配置，密钥只供本次启用。停用不会卸载本机程序。0.5.1 安装的旧组件不会被加载或删除。

[Anthropic 的第三方应用规则](https://code.claude.com/docs/en/legal-and-compliance)要求使用获准的开发者认证。VibeOne 不复用 Claude 订阅登录，不接受 OAuth 令牌。不要把密钥放在对话、截图、终端命令或项目文件里。聊天页和 Host 不接收这里填写的密钥。

只使用 Claude 时，取消勾选 Codex 后启用。首次点「新建对话」可选择角色预设，确认「创建并选择成员」，再核对对话。已有 Claude 成员时会优先选中。两个引擎同时启用时，请在「创建成员」选择 Claude Code，再将该成员加入对话。切换配置不会自动更改已有对话的接收者。

## 检测、数据与故障处理

- **已检测到** 仅表示找到了可执行文件，请核对路径并使用可信安装来源。检测不会验证发布者、版本、登录或额度。只检查文件信息，不运行程序、不加载 Shell 配置、不读取厂商登录文件。会检查常见用户目录、Homebrew、npm 和最多 64 个 NVM 条目。PATH 只调整已知目录的优先级。自定义位置和跟随项目变化的命令可能无法识别。程序更新后请重新检测。详见[目录规则](../design/chat/personal-quickstart.zh-CN.md)。
- **目录不可用** 时可点「恢复空白」。Codex 需要真实 `.git` 目录。请使用无密钥、无环境配置文件和链接的干净副本，避免含 `.env*`、`.codex`、`.claude` 或 `node_modules/.bin` 链接的目录。智能体执行与本机 Git、终端工具的授权分开。目录检查不能替代系统隔离。
- **启动失败** 时核对安装包和本机 `127.0.0.1:4331` 端口。退出其他 VibeOne 应用或本机网页服务 后再试。请保护 `~/VibeOne-personal-v1` 的私有权限，升级前在退出后备份。主应用与本机网页模式复用这里的项目和历史。界面草稿为临时数据。官方工具和本机执行目录还可能保留各自的会话数据。
- **发送不可用或执行失败** 时确认项目、成员引擎、网络、官方登录或开发者 Key 和额度。当前授权只处理启用后新发的消息。旧消息可能挡在队首，请核对并取消旧排队项，或新建对话。失败后手动决定是否重试。不要把旧队列交给手动节点，除非已核对所有待执行内容。

## 其他接入方式

桌面端忽略继承的 `CHAT_*` 配置、厂商密钥和可执行文件覆盖。只有未开启网页访问的「本机运行」能启用桌面执行进程，授权只在这台 Mac 生效。Linux、升级与已发布的 0.5.1 连接工具见[按用途下载](downloads.zh-CN.md)。

自动验收覆盖镜像、签名、本机命令选择、切换、撤销授权和两套 SDK 的导入。使用临时模拟程序，不涉及厂商账号。真实推理与额度需要在已授权环境单独验证。
