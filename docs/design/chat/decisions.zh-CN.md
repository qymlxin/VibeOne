# 工具单次确认

[English](decisions.md) · [交互原型](decisions.html) · [工作台操作](operations.zh-CN.md) · [Claude 人工输入](https://code.claude.com/docs/en/agent-sdk/user-input) · [权限检查](https://code.claude.com/docs/en/agent-sdk/permissions)

## 权限边界

独立节点用 CHAT_INTERACTIVE=1 启用官方 Claude Agent SDK 回调。Mac 个人应用在[明确授权写入](personal-write.zh-CN.md)后对 Claude 启用逐次确认，无需环境变量。应用无法扩充供应商、传输、账号或工具。审批只交给主 Host 的原发起人。只读成员、其他管理员、设备、插件和执行节点都不能同意请求。不直连厂商接口、不检查登录会话、不借用凭据、不指定替代程序、不自动回答或永久放行。Codex 保留官方 TypeScript SDK 原有策略。

Read、Glob、Grep 沿用工作目录限制。独立节点没有 CHAT_EDIT=1 时不提供 Edit 或 Write。启用交互后，从自动同意名单移除写入工具，采用默认权限模式。已有路径检查钩子对合法的编辑和 AskUserQuestion 请求返回 ask，交由 canUseTool 处理，遵守 SDK 更严格的规则。确认后再检查工作区和路径。原始工具参数仅保留在节点内存中。专属提示只包含操作范围、相对路径和 UTF-8 字节数，或纯文本问题及选项。避免暴露项目正文、绝对路径、隐藏推理、密钥和原始事件。忽略预览及其中的指令。一次同意只涉及一次申请，不表示已经检查文件差异。如需精确审阅改动，请保持只读模式。

## 协议

- 运行中的 Claude 租约可在心跳中附带一个 request，每次回调生成新 UUID。Edit 或 Write 采用 {id,tool,path,bytes,removed,all}，只允许不超过 512 字节的可移植相对路径，每段文字最多 1 MiB。Write 的 removed 必须是 0，all 为 false。AskUserQuestion 采用 {id,tool,questions}，有 1–4 个不同的问题。每题 {question,multiSelect,options} 有 2–4 个不同的选项。问题、选项标签和说明分别最多 1,024、160、512 字节。拒绝格式错误、范围外工具、敏感路径和不可信预览，不执行提问中的 HTML 或 Markdown。
- 原发起人读取 resources/inbox/current 获得 {now,items,recent}。待处理项 {turnId,sessionId,expiresAt,request}。最近 20 条只保留 {id,turnId,sessionId,tool,state,updatedAt}，状态为 allowed、denied、expired 或 cancelled。界面按 Host 时间倒计时，已同意不代表执行成功。
- 命令 turn.respond {id,requestId,allow,answers?} 的 id 为轮次 UUID。仅同意 AskUserQuestion 时须按顺序填齐每题。每项为 {choices} 或 {text}。前者是从 0 开始、不重复的整数下标，单选恰好一个，多选至少一个。后者为最多 1,024 个 UTF-8 字节的文字。节点按问题原文把下标映射为 SDK 标签。拒绝答案数量不符、请求变更或其他并发决定。用原键重放同一命令只返回原回执。
- 请求号绑定项目和轮次，每个租约同时最多一项，每轮最多 64 次。首次心跳后有效三分钟，心跳不延长时限。匹配心跳中只交付一次 decision {id,allow,answers?}。如传输失败，节点中断。超时、取消、SDK 中断、格式错误、工作目录变化、断线或租约失效都不会放行。交付或失效后清理提示和答案，只保留摘要。多个 SDK 回调按顺序处理，租约仍按原有心跳机制过期。

## 交互检查

使用个人待办面板和会话内入口，展示成员、项目对话、范围、期限与误操作影响。可以返回或拒绝，默认不选中任何同意操作。进入面板不授权。检查小屏、双主题、键盘、多问题、拒绝与过期状态、断线恢复、租约核对、重复响应、Go 双副本和合成 SDK 回调。测试不需要真实模型流量。
