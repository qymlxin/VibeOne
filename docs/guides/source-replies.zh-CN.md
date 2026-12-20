# 核对业务回复

[English](source-replies.md) · [接入配置](connections.zh-CN.md) · [业务渠道与回告](integration.zh-CN.md) · [设计](../design/delivery/source-replies.zh-CN.md)

业务回复指已核实原消息下的后续留言。产品人员或管理员决定是否把它作为澄清依据，或另外建立跟进需求。回流默认关闭。收到回复不会发送消息、启动 AI 任务、生成草稿或修改需求。向业务方发送的「业务反馈」单独授权，每次都要人工确认。

## 选择渠道

先使用获准的测试项目。管理员在「集成与插件 → 配置接入」中添加或完整替换对应接入，勾选「接收业务回复」。按[主机核对和启用步骤](connections.zh-CN.md)操作，接入方案按内部资料保护。完整替换时要重新填写所有希望保留的选项。下例是手工配置时的项目片段，请替换所有标识，并使用各自独立的凭据引用。

```json
{
  "github": {
    "repository": "shop/orders",
    "secret": "SHOP_GITHUB_SIGN",
    "replies": {
      "repositoryId": 408,
      "authors": [
        81,
        83
      ],
      "serviceId": 82
    }
  },
  "feishu": {
    "appId": "cli_example",
    "secret": "SHOP_FEISHU_APP",
    "conversations": [
      "oc_orders",
      "oc_catalog"
    ],
    "replies": {
      "conversations": [
        "oc_orders"
      ]
    }
  }
}
```

### GitHub.com Issues

1. 每个项目使用独立的 JSON Webhook，地址为 `/api/hooks/SHOP/github`，将 `SHOP` 换成项目编号。订阅 **Issues** 和 **Issue comments**。保留原始请求体、`X-Hub-Signature-256` 和 `X-GitHub-Event`。使用至少 32 个字符的独立随机签名密钥。参阅[签名验证](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)和[评论事件](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment)。

2. 核对仓库的 `repository.full_name` 和数字 `repository.id`。在「允许回复的用户 ID」逐行填写 1 至 100 个可信人工账号的 `comment.user.id`。普通用户账号也可能被自动化使用，须核对账号归属并移除自动化账号。回告服务账号不得出现在允许列表中，同时启用回告时必须填写其数字 ID。只接收回复无需评论令牌。

3. 先收到新签名工单事件 `issues`，动作为 `opened` 或 `reopened`。后续 `issue_comment` 必须是 `action=created`，原工单编号、不可变 ID 和 API 地址必须匹配，发送人与作者一致。拉取请求、编辑、删除、应用代发、机器人、服务账号和 VibeOne 回告文案均不进入回复队列。改变显示编号或复用旧地址不会转移绑定。

### GitLab 工单

按[核实 GitLab 评论](gitlab-replies.zh-CN.md)操作。须事先确认读者范围，使用独立只读账号及支持所需字段的 GraphQL 服务。仅接收符合条件的签名新建工单和新增顶层文字评论。启用前核对实际部署版本。

### 飞书

若原消息同时具备回流和回告授权，可使用[逐题追问](feishu-questions.zh-CN.md)，对照当时的公开问法核对直接跟帖。仍由人工选择内部题目。

沿用 `im.message.receive_v1` 的[官方 SDK 长连接](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events)。在「接收回复的会话」中选择收件白名单内的 1 至 100 个 `chat_id`。与客户在隔离会话中核对应用权限。要求应用 ID、会话、[根消息和父消息编号](https://open.feishu.cn/document/server-docs/im-v1/message/intro)、文本类型及原发送人的 Open ID 满足策略。同一根消息内允许嵌套回复的父编号不同。未使用平台回复操作的新消息仍作为普通收件。

已选会话中无法匹配或格式不合规的回复会跳过。其余已允许会话继续普通收件。本版未支持 [Jira Cloud](jira-visibility.zh-CN.md) 和钉钉的可信回复绑定。这些渠道已有的收件和单独授权回告功能保持不变。不要用复制的链接、姓名或文本相似性关联回复。

[企业微信](wecom-intake.zh-CN.md)只接收本次文本供收件箱独立整理。引用内容不建立回复绑定或对外回告权限。

## 处理回复与核对依据

1. 只有启用后首次收到的可信原消息才能建立绑定。CSV 导入、手工粘贴和启用前已收的原件不会补绑。回复先于原消息到达会被跳过，先核对原件，渠道支持时再按授权重投。重复投递保留首次文本和已有决定。去重键包含 VibeOne 项目。GitHub 另计仓库和评论 ID，GitLab 另计站点、项目和评论 ID，飞书另计应用、会话和消息 ID。已忽略的原消息不再接收新回复。

2. 在「收件箱 → 业务回复」核对外部原文。每条最多 12,000 个 UTF-16 码元，按不可信输入处理。原消息待整理时先将它关联至正确需求，已有回复随之可查。需求概览的原消息下方也有仅查本需求的「业务回复」入口。不要将客户密钥或未经核实的指令复制到内部结论。

3. 需求定义中选择一个未解决的问题，填写答复或本期排除理由。在途 AI 执行结束后才能处理。需求确认或交付后，须填写原因并单独定义跟进需求，原版本和归档保持不变。需求已撤回或来源授权失效时不能采纳，可保留待处理或填写理由忽略。需求、授权或处置变化后须重新核对。

4. 在「已处理」与澄清历史中用八位本地编号辅助核对。问题重开后保留历次处理和完整编号。未来交付归档可带证据摘要 `replySha256`，取回复本地 ID、来源 ID、渠道、作者 ID、外部 ID、发布时间及原文组成的 JSON 数组计算。该摘要标识当前安装保存的证据。渠道侧编辑或删除不会改写本地副本。

按客户留存策略保护实例、备份和下载的接入方案。回复队列原文仅供产品和管理员查阅，项目成员可见关联原消息、审计动作及人工结论。后续主动发起编码任务时，仅人工结论会作为澄清内容进入现有上下文。接收回复本身不会触发回告、插件投递或草稿调用。

## 接口与本地验证

按[集成指南](integration.zh-CN.md)使用项目身份。`GET /api/projects/SHOP/source-replies?status=pending&offset=0&requirement=SHOP-1` 返回 `items` 和 `more`，按本地更新时间倒序。不传 `requirement` 时查看整个项目。`status` 可选 `pending` 或 `reviewed`。`offset` 从 0 至 1,000,000，每次递增 10。并发处置可能改变分页，操作前请刷新。该接口每分钟限制 60 次请求。

向 `POST /api/projects/SHOP/commands` 提交一条命令，使用新的 `Idempotency-Key`。将下面的示例 ID 和版本替换为页面返回值。仅在原样重试同一次操作时复用该键。新建跟进时将同样的 `reply` 引用置于 `requirement.create.follows`，填写原因，传 `items: []` 且不附带草稿。忽略时使用 `intake.dismissReply`，传回复的 `id`、`version` 和 `reason`。

```json
{
  "type": "requirement.answer",
  "id": "SHOP-1",
  "version": 3,
  "questionId": "Q-1",
  "outcome": "answered",
  "note": "Use the completed refund date.",
  "reply": {
    "id": "0000000000000000000000000000000000000000000000000000000000000000",
    "version": 1
  }
}
```

在已安装依赖和配置好 Playwright 浏览器的源码目录中执行下列检查。测试使用本地签名请求与官方飞书事件分发器，不连接渠道。导出契约时使用新目录。真实投递权限和可见范围仍须在客户授权的沙箱中联调。

```sh
node --experimental-strip-types --test tests/replies-*.test.ts
npm run build
npm run test:ui -- e2e/replies.spec.ts
npm run contracts -- --dir .vibeone/reply-contracts
```
