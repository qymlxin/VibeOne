# 核实 GitLab 评论并交由人工处理

[English](gitlab-replies.md) · [接入方案](connections.zh-CN.md) · [业务回复](source-replies.zh-CN.md) · [协议设计](../design/delivery/gitlab-replies.zh-CN.md)

将已核实的 GitLab 工单顶层评论送入「收件箱 → 业务回复」。产品人员或管理员核对原件，选择问题并另写结论。收取回复不会授予回告权限、启动 AI 执行、发送提醒或创建任务。此项默认关闭，原有工单收件可独立使用。

**启用前先验收。** GitLab 19.1 起普遍支持[签名令牌](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens)。GitLab 仍将 [`Query.note`](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/query_type.rb) 标为实验功能。实际部署版本必须完整支持下述查询和签名字段，仅凭版本号无法确认兼容性。GitLab 升级后要重测。控制项或字段无法核实时保持关闭。

## 1. 选择项目和账号

- 选择专用 GitLab 项目。普通评论和工单正文须已获准供对应 VibeOne 项目的**全体**读者查看。核查成员范围、访客、后续邀请、导出、备份及保留期限。Webhook 在筛选前可能携带其他内容，须确认允许进入该服务的范围，并关闭代理的载荷日志。其余资料放在其他项目。

- 填写准确的 HTTPS 项目主页，省略末尾斜杠、查询参数、凭据和 `.git`。GitLab API 须位于同一站点的 `/api/graphql`。需要额外路径前缀或重定向的部署不在支持范围内。仅放行到获准 GitLab 服务的 HTTPS 出站请求，保留证书校验。

- 建立专用、会过期的[项目访问令牌](https://docs.gitlab.com/user/project/settings/project_access_tokens/)，仅授予 [`read_api`](https://docs.gitlab.com/api/graphql/#authentication) 和读取所需字段的最低角色。通过获准的管理工具使用 GitLab [当前用户接口](https://docs.gitlab.com/api/users/#retrieve-the-current-user)核对账号数字 ID。VibeOne 每次查询都核对该读取账号。令牌权限和有效期仍须由管理员检查。

- 逐行填写 1 至 100 个不同的有效人工账号数字 ID。即使注册为普通用户，自动化使用的账号也要排除。读取与回告账号必须分开，均不能作为回复人。账号类型本身无法证明实际操作者身份。

## 2. 在主机上核对接入

在「集成与插件 → 配置接入 → GitLab Issues」中新增或完整替换接入。填写要保留的全部选项。勾选「接收业务回复」，填写读取账号与作者 ID，最后确认读者范围。修改其他字段会清除确认。仅在同时勾选「允许人工回告业务方」时填写另一个回告账号 ID。表单中不要填写令牌。

按[主机启用与回退步骤](connections.zh-CN.md)操作。试算时检查项目主页和准确的 `/api/graphql` 目标、`audienceApproved`、`replyAuthors` 人数和 `inboundReplyDigest`。对照私有方案检查实际账号清单。将只读令牌放在用途为 `VERIFY` 的 `operator` 私有文件中，可选的回告令牌另存 `COMMENT` 文件。使用试算显示的准确引用名称。主机生成签名密钥。各项目、各用途不得复用令牌。备份、停止写入服务、应用已核对的方案，检查实例后重启。

下列手工配置项目片段仅启用接收，编号和账号都是示例。`secret` 和 `token` 为私有文件引用。若增加 `gitlab.feedback.token` 开启人工回告，须同时在 `gitlab.replies.serviceId` 指定独立回告账号的数字 ID。移除这两项可恢复为只收取。

```json
{
  "gitlab": {
    "projectId": 42,
    "projectUrl": "https://gitlab.example/team/orders",
    "secret": "SHOP_GITLAB_SIGN",
    "replies": {
      "token": "SHOP_GITLAB_READ",
      "readerId": 61,
      "authors": [71, 72],
      "audienceApproved": true
    }
  }
}
```

## 3. 配置签名事件

为项目配置独立的 [Webhook](https://docs.gitlab.com/api/project_webhooks/)，地址为 `https://vibeone.example/api/hooks/SHOP/gitlab`，替换主机和 `SHOP`。设置与 `gitlab.secret` 对应的完整 `whsec_` 签名令牌，解码后须为 32 字节。开启 TLS 校验。启用 `issues_events`、`note_events`，关闭保密工单、保密评论和其他无关事件。采用 GitLab 默认 JSON 格式。保留原始字节及 `webhook-id`、`webhook-timestamp`、`webhook-signature`、`X-Gitlab-Event` 头。只传静态 `X-Gitlab-Token` 无法验签。

1. 在新建测试工单前完成订阅。取得新绑定的[工作项](https://docs.gitlab.com/user/project/integrations/webhook_events/#work-item-events)须包含 `Issue Hook`、`object_kind=issue`、`event_type=issue`、`action=open`、`type=Issue`、`confidential=false` 以及匹配的项目。须有不可变 ID、项目内编号 `iid` 和 `created_at`。工单及评论各自的签名时间、创建时间均须在相应收件时间前后五分钟以内。重新打开仍按原收件规则处理，不能为已有记录补授权或重建历史绑定。

2. 用获准账号在该工单上新增一条**顶层文字评论**。[评论事件](https://docs.gitlab.com/user/project/integrations/webhook_events/#comment-on-an-issue)须含 `Note Hook`、`object_kind=note`、`event_type=note`、`action=create`、`noteable_type=Issue`、`internal=false`、`system=false`、`issue.type=Issue`、`issue.confidential=false`。核对编号与评论地址，创建时间和更新时间须相同，纯文本限 12,000 个 UTF-16 代码单元。缺失可见性证据、编辑、嵌套讨论、附件、合并请求、导入、自动化或本系统回告均不能通过核验。

3. 原件和策略匹配后，仅向同源地址发出**一次** `POST /api/graphql`。变量为 `gid://gitlab/Issue/<id>` 与 `gid://gitlab/Note/<id>`。工单使用不可变 ID，勿填项目内编号。项目和工单的 ID 均须为 GraphQL `Int` 支持的正数，上限 2,147,483,647。请在获准的沙箱中用指定读取账号核对以下完整查询。所选字段不含正文、邮箱或显示名。

```graphql
query VibeOneVerifyIssueNote($issue: IssueID!, $note: NoteID!) {
  currentUser {
    id
    active
  }
  issue(id: $issue) {
    id
    iid
    projectId
    confidential
  }
  note(id: $note) {
    id
    noteableType
    noteableId
    internal
    system
    imported
    createdAt
    updatedAt
    lastEditedAt
    lastEditedBy {
      id
    }
    author {
      id
      active
      bot
      human
    }
    project {
      id
      fullPath
    }
  }
}
```

项目路径与编号须一致，读取账号须匹配且有效，作者须匹配并满足 `active=true`、`human=true` 和 `bot=false`。工单当前须为非保密，评论须为非内部、非系统、非导入。时间按 GitLab 精度一致，`lastEditedBy` 必须显式为 null。字段缺失、隐藏或冲突均不接收。不使用替代查询，也不自动重试。

## 4. 验收与恢复

在已按锁文件安装依赖的开发工作树中执行离线检查。检查签署合成事件并模拟 GitLab 读取，不访问真实租户。

```sh
npm run verify:gitlab-replies
npm run build
VIBEONE_TEST_PORT=47931 VIBEONE_BROWSER=chrome npm run test:ui -- e2e/gitlab-replies.spec.ts
```

在获准的测试租户中检查首条普通评论恰好生成一条待处理记录、原文链接正确、重复投递不新增、观察员不可见，以及[业务回复](source-replies.zh-CN.md)中的独立人工处置。用无敏感信息的测试标记检查未授权作者和内部、保密来源，确认这些标记没有被保存或转发。测试读取账号撤权、路由阻断和 TLS 策略。通过模拟无法证明这些租户条件。

| 响应                       | 操作核对                                                                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `200` 含 `id`              | 核对 `duplicate` 及对应队列记录。                                                                            |
| `200` 含 `ignored`         | 核对启用时间、原件、准确事件字段、读取与作者策略。无自动补录。                                               |
| `400`、`401`、`403`、`413` | 核对 JSON、密钥、签名头、时钟、项目授权及 512 KiB 请求上限。                                                 |
| `409`                      | 评论编号已绑定到其他原件，须排查来源。                                                                       |
| `429`                      | 每项目最多同时读取四条、等待重投八条、滚动每分钟发起六十次。每台服务同时读取十六条。另受通用 HTTP 限流约束。 |
| `503`                      | 核对读取令牌、查询支持、DNS、TLS 和重定向。单次读取限四秒和 32 KiB JSON，不返回上游详情。                    |

轮换或停用前先停止投递评论。移除或替换回复范围，应用已核对的方案并重启。替换后同步更新 GitLab 签名令牌。用新建测试工单核实投递，按回退策略处理旧令牌，并再次核查项目读者。核实仅在收件时进行。来源后续编辑、删除或改权不会自动擦除本地证据和备份。请按获准的留存与删除流程处理。

Jira Cloud 保留原有工单收件和人工回告。[子评论可见性](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/)可能继承父级。标为公开的[服务请求评论](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/)也可能只对该请求的参与者可见。因此 VibeOne 暂不接收 Jira 评论。
