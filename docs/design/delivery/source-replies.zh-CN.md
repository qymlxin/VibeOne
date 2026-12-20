# 让业务回复回到需求

产品人员可以明确[回告业务方或追问](feedback.zh-CN.md)。经核验的回复应保留在原工单或消息旁，由人判断它影响什么。入站回复独立选配，无需出站凭据。沿用[业务澄清](clarification.zh-CN.md)、[跟进关联](follow-up.zh-CN.md)和现有 SDK 边界。收到回复不会自动执行、答复问题、创建工作、发送外部消息或进入草稿。

## 来源与信任

- [GitHub 工单评论](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment)也包含拉取请求。先核对[原始请求体 SHA-256 签名](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)。按 Octokit 的[事件结构](https://github.com/octokit/webhooks/blob/main/payload-schemas/api.github.com/issue_comment/created.schema.json)和[评论结构](https://github.com/octokit/webhooks/blob/main/payload-schemas/api.github.com/common/issue-comment.schema.json)检查新建事件。要求仓库名称和数字 ID、工单号和不可变工单 ID、规范工单地址均匹配，发送人与评论作者是同一个白名单内的人工账号。忽略拉取请求、编辑、删除、应用代发、机器人、排除的服务身份及 VibeOne 回告文本。启用回告时必须填服务账号 ID，且不得列入人工白名单。

- 在指定飞书会话中复用[官方 SDK 事件分发](https://github.com/larksuite/node-sdk)和[消息关系](https://open.feishu.cn/document/server-docs/im-v1/message/intro)。准确匹配应用、会话及根消息。仅接受与原消息发送人 Open ID 相同的用户文本回复。父消息和根消息 ID 是明确的回复标记。启用此选项的会话中，无效或无法匹配的回复不能退回普通收件。其余会话保留现有行为。

- 参考 [Chatwoot 的回声事件处理](https://github.com/chatwoot/chatwoot/blob/develop/app/jobs/webhooks/whatsapp_events_job.rb)与 [GitHub 重投指南](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)，区分投递与消息身份。GitHub 按项目、仓库 ID 和评论 ID 去重。飞书按项目、应用、会话和消息 ID 去重。重投不改首次原文与任何决定。文字相同或乱序送达的不同消息分别保留。

- [GitLab 评论构建器](https://gitlab.com/gitlab-org/gitlab/-/raw/master/lib/gitlab/data_builder/note.rb)使用的[用户事件字段](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/models/user.rb)缺少可靠的机器人标记。[GitLab 回复核实](gitlab-replies.zh-CN.md)在接收签名评论前增加独立只读查询。Jira 和钉钉回复匹配暂缓，待能可靠确认身份、可见性和父消息后再接入。两者现有收件与出站行为保持不变。

## 证据与决策

1. 只在启用时为新收到且已验证的原始消息保存私有绑定，与出站回告地址分开。既有、手动、CSV 和通用收件不补绑。接收和引用时均复核当前策略与原消息身份。原消息未到时忽略回复，不生成孤立记录。原消息到达后可以接收经验证的重投。已忽略的来源不再接收新回复。

2. 原文最多 12,000 字，单独维护处理状态。复用已有项目和记录键以及带索引的来源资源 ID。只有产品人员及管理员能读取回复队列，按当前关联查找需求。先回复后人工关联的消息仍随原来源保留。接收时的审计事件不属于插件订阅组。审计、提醒、回告、整理提示词和编码上下文均不含外部原文。

3. 对需求定义中的有效需求，需已有未解决的问题、人工填写的答复或排除理由、产品权限、无在途执行且需求和回复版本均匹配。一个事务中关联证据并处理回复。仅人工结论进入现有澄清上下文。问题重新打开时保留既往证据。

4. 已确认或已交付的工作只能明确新建跟进，填写原因并单独定义需求。保留原版本和归档。已撤回需求不可采纳证据或发起跟进。忽略待处理回复必须给出原因。保留本地决定、处理人、时间和去向供复核。后续交付归档仅增加可选的证据摘要。

## 原型与验证

收件箱为产品人员提供紧凑的**业务回复**入口和待处理数。相关需求的来源区提供同一入口，仅查看本需求。沿用现有对话框，区分待处理和已处理，每页十条，展示渠道、时间、文字摘要和去向。点击后聚焦阅读，呈现完整纯文本、原来源、人工结论输入或跟进操作，并单设忽略入口。跟进复用现有表单，不自动复制正文。返回时恢复焦点。使用现有中性底色与字体、明确状态文字和细窄的左侧强调线，320 px 下控件可换行。

澄清历史的处理记录和已处理回复详情显示同一个本地回复编号的前八位。问题重新打开后，便于核对每次采纳的依据。完整编号保存在带版本的记录中，显示编号不授予权限。需求来源区将本需求的回复入口放在原消息下方，与发送业务反馈的操作分开。需求没有可信回复绑定时隐藏入口。打开队列时清除上一步的成功提示，防止遮住跟进操作，保留断线提示。

在现有 GitHub 和飞书接入表单中加入默认关闭的回复开关。按选择显示仓库、账号编号或会话范围。预览时说明接收与主动发送的区别。实现前独立验证原型的明暗主题、桌面和移动端、键盘、长文本、加载、空状态、错误、过期版本及重试。使用隔离数据验证签名回调、重投、乱序、身份不符、历史导入、权限、原子处置、跟进、暂停状态和无外部副作用。
