# 个人桌面启动与本机智能体

[English](personal-quickstart.md) · [当前界面](../../guides/personal-desktop.zh-CN.md) · [0.5.1 原型](personal-quickstart.html) · [Host 决策](../../adr/0004-chat-hosts.zh-CN.md) · [运维节点](execution-node.zh-CN.md)

## 设计决策

[单一桌面入口](one-desktop.zh-CN.md)支持本机运行或连接远程 Host。下列规则适用于未启用浏览器访问的本机模式。ADR 0004 中的独立浏览器、工作区与 CLI 仍可使用。

在安装了 Mira 0.0.936 的 Mac 上能看到按工具设置默认程序与允许本机登录的选项。安装包中有公开的 App Server 和 stream-json 协议名称，只能作为集成线索，无法证明某次会话实际走的路径。借鉴交互体验。禁止增加这些通信通道、ACP、命令行桥接、逆向认证或账号共享。发布前复核官方 SDK 和服务约定。

[Mira](https://mira.pro/docs/quickstart) · [Codex SDK](https://developers.openai.com/codex/sdk/) · [Codex exec](https://developers.openai.com/codex/noninteractive/) · [Codex settings](https://developers.openai.com/codex/config-basic/) · [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) · [Anthropic](https://code.claude.com/docs/en/legal-and-compliance) · [Electron](https://www.electronjs.org/docs/latest/api/utility-process)

## 首次使用

- 选择本机后启动 Rust，打开已有项目。可信离线设置面板沿用四条品牌图形、两行智能体、工作目录与单一主操作。核验明暗主题、320 像素、长路径、键盘顺序、焦点、等待、缺失、错误、重新检测与 Esc。
- 检测到 Codex 后默认勾选。[Codex SDK](https://developers.openai.com/codex/sdk/) 通过 `codexPathOverride` 接收已核对的真实路径，只有已安装程序可自行使用默认认证与个人配置。禁止导入凭据、端点或强制指定账号。[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) 接收 `pathToClaudeCodeExecutable`、隔离目录与本次启用的开发者密钥，禁止使用订阅登录。
- 展示项目、目录和费用提示。默认使用私有空白目录，也可在系统选择器中选取可信工作副本。授权仅覆盖该项目的**新**消息。可以跳过、重新打开设置或停用。打开、检测、启用与切换均不请求模型，禁止静默换引擎或重试付费请求。

## 工作台状态

[工作台原型](personal-workspace.html) · [连接中](personal-workspace.html?loading) · [重试](personal-workspace.html?error)

沿用既有登录页布局、四横条标识和主题色。专用应用只显示进度、重试或重新加载，不显示密钥输入框。项目起步页和设置都能打开本机智能体。隐藏配对、节点密钥提示和服务端配置。输入框始终允许编辑草稿，底部保留键盘可达的本机智能体入口。区分节点心跳与厂商实际登录。浏览其他项目不会移动授权，需从设置中停用当前项目后再启用其他项目。

全部目标引擎和所需输入能力均可用时才允许发送。仅桌面专用模式在检查幂等回执后复核有效授权和可用性。条件变化时 Host 返回 HTTP 412，保留草稿、更新状态，用户可手动重试。队列提示如何处理早先的消息。SDK 失败提供官方登录指引。退出会停止专用应用。其他客户端维持手动连接、配对和离线排队。

## 回到对话

[首位 Claude 成员](personal-member.html) · [名称冲突](personal-member.html?error)

个人执行进程首次成功轮询本机 Host 后才能报告就绪。关闭设置或执行进程异常退出时，通过不带数据的事件通知聊天页刷新当前项目。事件不含状态、路径、授权或账号信息。保留定时刷新与 Host 的检查。刷新不得自行创建会话、切换现有接收者或发送草稿。

仅 Claude 可用时，新建对话优先选中 Claude 成员。若项目中尚无此类成员，复用成员表单并预选 Claude，说明原因，保留角色预设和重名检查，也可选择已有成员。确认后在普通新建对话窗口核对刚创建的成员。明确指定成员、另建独立成员与编辑场景保留已有引擎。沿用原有面板、焦点顺序、滚动与双主题。浏览器、手动版和服务端默认行为不变。

## 查找已安装的命令

只检测 `codex` 和 `claude`，不运行它们。检查 `~/.local/bin`、`~/.node/node_global/bin`、`~/.npm-global/bin`、`~/.bun/bin`、`~/bin`、`~/Library/pnpm`、`~/.local/share/pnpm`、`~/.local/share/fnm/aliases/default/bin`、`~/.yarn/bin`、`/opt/homebrew/bin`、`/usr/local/bin`、`/usr/bin` 和 `/bin`。PATH 只能调整这些目录的顺序。需要时最多检查 `~/.nvm/versions/node` 下的 64 个名称，识别真实 `vX.Y.Z/bin` 目录。忽略 Volta、asdf 和 mise 中会跟随项目切换的入口。不读取 Shell 配置、CLI 配置或登录文件。

在检测、授权、启动执行进程和实际使用时检查属主、权限与文件身份，记录链接与真实目标。拒绝项目内路径或意外替换。npm 的 JavaScript 入口优先选择同目录的 `node`，缺失时再检查允许的安装目录。检测不能确认发布者、版本兼容性、登录或额度，请使用可信来源并核对显示的路径。

## 安装与刷新

命令缺失时提供 [Codex CLI](https://developers.openai.com/codex/cli/) 或 [Claude Code](https://code.claude.com/docs/en/setup) 固定官网链接。不接受动态地址、不内置安装器、不改全局软件包、不自动下载。重新检测清除写入意向和密钥输入。仅检测到 Claude Code 后才可展开密钥输入框，关闭、停用、重新检测、收起或尝试启用都会清空。旧组件保留在原处，执行进程不在该处查找。

## 预览包完整性

Apple Silicon 构建对 VibeOne 应用与 Electron 辅助包使用临时签名。先验证内部框架，只签需要封装的包。禁止重新签署 SDK 资源。解压后检查完整应用签名，逐个比对随包 SDK 与构建清单，发布 SHA-256 校验和。临时签名不提供可信开发者身份。预览包没有 Apple 公证。遵循 [Apple 发布指引](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac)及设备安全策略。

## 信任边界和生命周期

1. 本机会话与服务端配置分离。只通过私有管道从本次启动且绑定指定回环端口的子进程取得 VibeOne 临时授权。长期 owner 和节点密钥不交给 Electron。仅为当前聊天主框架、精确同源和指定的本人请求使用授权。聊天页只有占位符和打开设置的能力。页面不得获取原始密钥、启动授权、访问本机路径、配对设备或访问节点。独立核验可信随包设置面板。网页和插件均无法启用执行器。
2. Rust 专用桌面模式只服务交互桌面所有者及一份已批准的执行授权。绑定项目、授权代次、引擎和固定节点标识，核对项目未归档。在创建轮次的事务内标记新任务。普通接入端、早先排队任务、重复回执、上次启用的任务均不获取新授权。保持队列顺序、取消、单活动租约、项目和上下文检查。停用时停止领取、废弃授权并中断执行。旧队首可能需要手动取消才能处理后续消息。
3. 执行进程独立于展示进程。复用原有官方适配器、租约和取消逻辑。通过父子私有通道传递已验证的启动参数。Codex 官方认证目录与临时图片、执行状态、Claude 私有目录分开。按会话固定工作目录身份，切换已绑定的目录需新开会话。默认只读，不继承父进程的模型密钥、代理配置、任意服务端参数或 SDK 路径覆盖。
4. 不持久化本次授权或模型密钥。启动失败、组件故障、退出登录、端口冲突、Host 异常退出或关闭时停止相应能力。沿用原有 Host 私有目录保存历史。高级入口保留本机明文数据的选择维持原规则。

## 验收

先用合成场景核验交互原型。发布前在全新的临时用户目录启动真实个人包，不使用模型账号、用户凭据或外部模型请求。覆盖已安装与缺失命令、链接、伪造来源与既有服务端配置、启动竞争、旧授权、重复回执、错误项目和目录、SDK 缺失和失败、取消、重启。推理只使用 SDK 替身。核对官方依赖和打包、工具版排除个人能力、主线提交、校验和及 PR 和 main 的所有检查。用已验证的主线版本发布，标明平台、签名及真实账号验收限制。
