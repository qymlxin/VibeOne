# 企业微信智能机器人长连接收件

[English](wecom-intake.md) · [接入方案](connections.zh-CN.md) · [消息核对](intake-drafts.zh-CN.md) · [回复边界](source-replies.zh-CN.md)

## 选型与来源核对

服务端使用[企业微信开发者团队的 Node SDK](https://github.com/WecomTeam/aibot-node-sdk)。该团队的[官方插件清单](https://github.com/WecomTeam/wecom-openclaw-plugin/blob/main/package.json)依赖 `@wecom/aibot-node-sdk`。[腾讯 WeKnora](https://pkg.go.dev/github.com/Tencent/WeKnora@v0.9.1/internal/im/wecom)也列出同一 Node SDK 和[长连接协议](https://developer.work.weixin.qq.com/document/path/101463)。仅使用 SDK，不引入插件、其他传输方式、个人登录态、Webhook、公网入口或编码模型。

固定[公开源码清单](https://github.com/WecomTeam/aibot-node-sdk/blob/80615b987ef69c6028ad764924609247c0725955/package.json)标注的 `1.0.6`。2026 年 12 月 19 日核对其 ESM 源码映射中 13 个模块，与该公开版本逐字节一致。npm 的 `1.0.7` 对 WebSocket 输入处理另有修改。此项比对用于来源核对，尚未验证可复现构建。发布包和 README 均声明 [MIT](https://opensource.org/license/mit)，分发时保留适用声明。SDK 无安装钩子，安装时禁用脚本并在锁文件中保留完整性值。隔离依赖检查通过 29 个注册表签名校验，审计未报告已知漏洞。锁版后再次审计生产依赖，保留既有版本，后续升级独立复核。

## 授权与依据

- 项目管理员配置一个独立的公有云机器人。必填企业 ID、机器人 ID 和至少一项明确授权。群聊按 `chatid` 与 `from.userid` 精确配对，私聊使用单独的用户列表。不支持通配、继承授权或自动加入。机器人 ID 全实例独占，运营方提供的专用凭据不可复用。沿用主机核对、生效、重启和回滚流程。主机输出用数量和摘要展示策略变化。

- 仅通过 SDK 的 [WSClient](https://github.com/WecomTeam/aibot-node-sdk/blob/main/src/client.ts) 连接默认 `wss://openws.work.weixin.qq.com`。保持 TLS 校验，限制消息大小和重试，关闭 SDK 日志。只有 `authenticated` 后且策略仍有效才受理 `message.text`。断连、出错、被其他连接替代、吊销或停机后停止收件。认证失败后不使用被拒凭据继续尝试。认证和心跳仅用于传输，不调用业务发送、回复、下载、上传或解密接口。

- 按 [SDK 消息字段](https://github.com/WecomTeam/aibot-node-sdk/blob/main/src/types/message.ts)校验消息和机器人身份。跳过自身、机器人标记、VibeOne 回告回音及非文本，忽略引用内容和临时回复地址。仅保留用户本次输入的文本。复用已有收件索引和同会话筛选。按项目、机器人和 `msgid` 去重，会话按项目、企业、机器人、会话类型及目标隔离。重复消息不能改写首份依据或转移会话。诊断区分重复投递与新收件。群聊标签使用会话摘要前缀，收件记录和审计说明均不写入路由所用的原始群 ID。

- [官方消息解析器](https://github.com/WecomTeam/wecom-openclaw-plugin/blob/main/src/message-parser.ts)把 `from.corpid` 作为可选字段，SDK 也允许文本缺少 `create_time`。默认拒收缺少这些字段的消息。管理员在受控租户验证后，可分别允许确实缺失的字段。始终拦截空值、空字符串、身份冲突和格式不正确的消息。时间戳早于认证时刻、超过五分钟或超前主机一分钟时拒收。缺企业 ID 时只剩专用机器人和精确会话及用户范围可作依据。缺时间戳时无法证明新鲜度。收件界面展示这两类限制。不用显示名称推断发言人类型或企业归属。

- 保留来源编号、发言人、会话、可用的发送时间、本地收件时间、策略摘要及证据标记。不记录凭据值、原始回调、请求头或临时地址。原始编号仅限客户项目内。不会建立外发绑定或发起 AI 执行。人工归集后可以沿用既有核对步骤，将选定文本明确提交至项目草稿服务。

## 交互与验证

在业务收集接入项中加入「企业微信」。沿用现有表单和固定操作区。先填身份编号，再逐行填写群聊配对和私聊授权，最后放置两个默认关闭的例外及明确风险提示。仅展示主机凭据用途。表单内展示错误，返回恢复键盘焦点。集成页显示认证状态，管理员可见最近一次检查摘要，诊断不含个人数据。收件箱复用渠道徽标和筛选器，显示紧凑的核对信息。来源详情展示完整消息 ID。纯文本在窄屏自动换行，保留现有品牌和导航。

实现前使用独立原型，在 1440、930、390 和 320 像素及明暗主题下验证键盘、加载、空状态、校验和错误。正式界面使用独立私有项目测试。本地 SDK 演练仅使用合成消息，覆盖重连和停机、机器人及企业或群与用户不符、实际缺项、重投、过期、无自动操作、脱敏、审批生效、回滚及已有配置前后对比。不访问真实渠道或客户服务。
