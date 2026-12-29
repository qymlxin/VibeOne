# 对接企业项目

[English](integration.md) · [安装](install.zh-CN.md) · [配置样例](../../deploy/examples/project.json) · [插件 SDK](../../packages/plugin-sdk/README.zh-CN.md)

## 离线验证接口

```sh
npm run contracts -- --dir .vibeone/contracts
npm run verify:integrations
```

导出命令在新目录生成 `openapi.json`、`setup.schema.json`、`project.schema.json` 和 `command.schema.json`。[OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) 文件覆盖公开路由和可选的企业整理 Webhook。浏览器会话和执行器租约属于内部接口。请求结构来自运行时校验器，读取结果仅描述概要，完整类型见 [views.ts](../../packages/contracts/views.ts)。服务额外校验地址策略、关联对象、凭据、重复请求、权限与流程状态。`instance:check` 可离线检查配置与密钥引用。

联调演练用临时凭据启动本机 HTTP 服务，验证收件、角色权限、CI、审批、下发、回执、健康检查、事件恢复及订阅。业务服务与外部流水线由本地模拟，不调用模型或实际部署。

## 发送第一张工单

按[安装指南](install.zh-CN.md)使用 `--intake` 创建并启动 `SHOP` 项目。在交付模块根目录（`delivery/`）另开终端，发送 [CloudEvents 1.0 示例](../../deploy/examples/ticket.json)。凭据不会出现在 URL 或 curl 参数中，请关闭 Shell 命令跟踪。

```sh
INSTANCE=${INSTANCE:-.vibeone/company}
BASE=${BASE:-http://127.0.0.1:4318}

printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_INTAKE_KEY")" |
  curl -fsS --header @- -H 'Content-Type: application/cloudevents+json' \
    --data-binary @deploy/examples/ticket.json "$BASE/api/hooks/SHOP/intake"

printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_OWNER_KEY")" |
  curl -fsS --header @- "$BASE/api/projects/SHOP/queue?kind=intake&scope=pending"
```

首次 POST 返回 `id` 和 `duplicate: false`。重复投递返回原 ID 和 `duplicate: true`。第二条命令使用成员凭据读取待分拣消息。同一项目中 `source` 与 `id` 共同标识首次收件。新消息请用新事件编号。`data.text` 最多 24,000 个字符，可选原文链接使用 HTTPS。

成员还可以用唯一编号提交操作。重试时保留原编号及内容。不同操作要使用新编号，下例再次独立操作前运行 `unset IDEMPOTENCY_KEY`。

```sh
IDEMPOTENCY_KEY=${IDEMPOTENCY_KEY:-$(openssl rand -hex 16)}
printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_OWNER_KEY")" |
  curl -fsS --header @- -H 'Content-Type: application/json' \
    -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
    --data-binary '{"type":"intake.add","text":"Check masked phone numbers on order download."}' \
    "$BASE/api/projects/SHOP/commands"
```

操作接口要求 `Idempotency-Key` 匹配 `[A-Za-z0-9_-]{8,128}`，按项目和人员隔离。带版本的命令从 `GET /api/projects/SHOP/requirements/SHOP-1` 的 `item.version` 读取最新需求版本，或取相应实体上次写入返回的版本。遇到 409 重新读取并核对差异，不能修改内容后沿用旧编号。请求体限制 512 KiB。格式错误通常返回 400，凭据错误 401，无权访问 403 或 404，业务约束 422，限流 429。

## 连接现有业务渠道

- **Jira Cloud**。按照 [project.json](../../deploy/examples/project.json) 配置 `jira`，填入 `https://example.atlassian.net` 形式的站点地址、字符串形式的数字项目 ID、大写项目键、一个标签和独立密钥引用。配置[签名管理员 Webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/)，地址为 `/api/hooks/SHOP/jira`，填入相同的独立随机密钥，至少 32 个字符。启用正文，保留原始 JSON 字节和 `X-Hub-Signature`，只订阅工单创建，JQL 可填写 `project = SHOP`。请选择 VibeOne 项目全员均可读取的独立项目，标签无法替代 Jira 的访问权限。

  **升级前请[在本机检查建单样本](jira-visibility.zh-CN.md)。** 目标项目中带指定标签的新工单必须显式包含值为 JSON `null` 的 `issue.fields.security`。缺失时返回 `422 jira_security_missing`。切换入口前请核对失败的投递。

  按[测试工单示例](../../deploy/examples/jira.json)创建工单，创建时就要加上配置的 `delivery` 标签。到「收件箱」选择 Jira 来源，打开原文核对 `/browse/` 链接。更新事件、无指定标签和带工单安全级别的消息会跳过。只保留首次创建的收件，提取纯文本或允许的 ADF 文档节点，不抓取评论或附件。详见[范围和限制](../design/delivery/jira.zh-CN.md)。

- **GitLab 工单**。为工作项事件配置 `/api/hooks/SHOP/gitlab`，生成[签名令牌](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens)（19.1 起普遍可用）。将含 `whsec_` 前缀的完整值存入 `gitlab.secret` 引用的凭据。填写数字 `projectId` 和准确的 HTTPS 项目主页 `projectUrl`，末尾不带斜杠。保留 Standard Webhooks 三个头和原始 JSON 字节，时钟偏差应小于 5 分钟。工单收件接收已签名、明确标明非机密的打开和重开事件。如需评论回流，请在新建工单前完成[独立核验配置](gitlab-replies.zh-CN.md)。见[消息样例](../../deploy/examples/gitlab.json)。重试和重开保留首次收件，显示事件操作者。参阅[接入边界](../design/delivery/gitlab.zh-CN.md)。

- **GitHub**。`github.repository` 使用 `owner/repo`，`github.secret` 使用专用凭据引用。为 Issues 配置 JSON Webhook `/api/hooks/SHOP/github`，保留原始字节用于 [HMAC 验签](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)。已签名的 ping 会获确认。`opened` 和 `reopened` 按仓库与工单编号去重。

- **飞书**。企业应用使用官方[长连接事件 SDK](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events)。按需开通消息权限，订阅 `im.message.receive_v1`，把允许接收的 `chat_id` 写入 `feishu.conversations`。只接收指定会话的用户文本消息。

- **钉钉**。为机器人启用 [Stream](https://github.com/open-dingtalk/dingtalk-tutorial-nodejs)，`dingtalk.appId` 填客户端 ID，将 `conversationId` 准确写入 `conversations`。按 `msgId` 去重文本回调。一个应用只能绑定一个项目。两个渠道均主动建立出站连接。新接收且已核实的消息可按「同会话」筛选。收件与分组不会触发回告，人工回告需另行配置。

- **企业微信**使用[官方智能机器人 SDK](wecom-intake.zh-CN.md)建立已认证的长连接收取文本。按群与发言人精确配对或单独授权私聊用户。允许缺项前核对企业和发送时间依据。可使用「同会话」归集原件，不支持企业微信回告。

- **整理机器人**。每个项目可选一个 `bot.provider`，支持 `enterprise`（[企业自有 HTTPS 服务](intake-drafts.zh-CN.md)）、`ark`（[火山方舟](https://docs.volcengine.com/docs/ark/chat-api?lang=zh)模型或推理接入点）和 `bailian`（[阿里云百炼](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)工作空间、地域及模型）。单独配置供应商凭据。产品人员核对接收方及 1 至 30 条待处理消息，序列化后最多 32,000 个 UTF-16 码元。云服务收到所选正文与整理指令。企业服务仅收到这些正文、协议版本和请求编号。人工核对草稿后再保存。机器人没有工具、仓库权限、执行权或自动批准能力。

```json
{"provider":"bailian","key":"BAILIAN_KEY","model":"replace-with-your-model","workspace":"replace-with-workspace","region":"cn-beijing"}
```

## 接入构建与发布系统

1. 全部任务有完成证据、代码尚未送审时，CI 任务使用 `quality.key` 向 `/api/hooks/SHOP/builds` 投递[构建事件](../../deploy/examples/build.json)。完整事件使用 `Content-Type: application/cloudevents+json`。二进制绑定模式以 `application/json` 发送内部 `data`，同时携带 `ce-id`、`ce-specversion`、`ce-type`、`ce-source`、`ce-subject` 和 `ce-time`。外层元数据须与 CDEvents 一致。参见[支持的构建格式](../design/delivery/builds.zh-CN.md)。

2. 替换全部样例值。核对 `quality.source`、OCI 包名、SHA-256 摘要、提交哈希、当前需求编号与修订号。通过交接人员或授权成员获取修订号。CI 凭据仅可上报。每份不可变报告使用唯一事件编号。必选检查必须全部通过，任何失败都会阻止送审。最新接收的合格报告在代码送审时绑定，并锁定准许发布的制品。CI 必须可信，VibeOne 无法独立证明实际构建的代码内容。

   如需[核对源码](../design/delivery/build-source.zh-CN.md)，在允许执行器编辑的项目启用 `quality.requireRunnerTree: true`。将[导出的补丁](workflow.zh-CN.md)应用到对应的初始提交，评审并按原样提交。在可信 CI 构建步骤中，生成文件前先读取实际检出的[提交及其根树](https://git-scm.com/docs/gitrevisions)。保持检出干净，避免引入未经评审的输入。

   ```sh
   COMMIT=$(git rev-parse --verify 'HEAD^{commit}') || exit 1
   TREE=$(git rev-parse --verify "${COMMIT}^{tree}") || exit 1
   export COMMIT TREE
   ```

   将两个值分别填入 `customData.commit` 和 `customData.tree`，禁止直接从执行器复制期望根树充当 CI 的实测值。构建面板会关联最近一次实际启动的编码执行，资料缺失或编码失败时阻止送审。根树不符时检查分支、补丁和合并内容，重新构建正确版本并使用新事件编号。若团队经常在导出后二次改动文件，建议保留默认关闭。该检查仍依赖可信 CI。

3. 发布环境使用 `environments[].delivery` 的 `webhook` 模式，填写 HTTPS 地址、出站 `signingKey` 和独立的环境回执 `receiptKey`。凭据及环境授权分别隔离。仅非生产环境支持手工模式。每个环境至少关联一个同环境检查项。运维人员应保持现有目标与检查配置稳定，直至关闭或完成回滚。

   [参考项目](../../deploy/examples/project.json)配置 `"promotionPath": ["preview", "canary", "live"]`，需同时设置 `quality`。依次指定 2 至 6 个不同的已有环境编号，仅末项允许生产环境。收到成功回执并完成检查后，运维按真实版本和依据向成员操作接口提交 `{"type":"release.promote","id":"SHOP-1","version":24,"nextEnvironment":"live","evidence":"预发验证通过"}`。然后为下一环境另行提交计划。策略或目标变化时暂停向前推进。参见[逐环境验证](../design/delivery/promotion.zh-CN.md)。沿用单环境交付时省略此属性。

4. 流水线通过 `readDeployment` 校验原始字节及目标，持久化去重尝试编号，并针对相同制品执行已批准的部署流程。禁止把用户文本当命令执行。HTTP 2xx 只表示收到请求。实际结果核实后，使用该环境的回执密钥作为 `Authorization: Bearer …` 向 `/api/hooks/SHOP/receipts/live` 投递[回执](../../deploy/examples/receipt.json)。原样保留请求中的 `requirement`、`attempt` 和 `artifact`。回滚请求的制品已经是回退版本。填写 `success` 和可追溯的结果依据，重试必须保持回执一致。

5. 结果不确定的下发不会自动重发。用尝试编号核查流水线和目标环境的真实状态，并使用匹配且通过鉴权的回执进行核对。不能为了释放环境伪造成功回执。按审计事件扩展时，给 `subscriptions` 配置专用签名密钥和事件组。订阅方仅收到编号及事件元数据，不包含业务正文或代码。参见[接收示例](../../packages/plugin-sdk/README.zh-CN.md)和[本地模拟流水线](../../scripts/partner-lab.ts)。

示例 `live` 环境启用 [Kubernetes 镜像核对](kubernetes.zh-CN.md)。请指定真实目标及接收端，通用流水线可移除 `resources[].image`。接收端的签名、回执和集群凭据必须分开。启用时，档案增加实测摘要、UID 和代次。

指标、Alertmanager 与各类资源的接入见[运维手册](operations.zh-CN.md)。

## 读取交付档案

收到 `release.close` 后，用项目成员凭据读取 `GET /api/projects/SHOP/requirements/SHOP-1/evidence`。详情中的 `hasEvidence` 表示存在档案。未交付和未保存快照的历史交付返回 404，完整性校验失败返回 409。仅有事件订阅密钥不能读取档案。

响应包含 `snapshot` 和 `sha256`。按返回的属性顺序执行 `JSON.stringify(snapshot)`，对紧凑 JSON 的 UTF-8 字节计算 SHA-256，末尾无换行。浏览器导出的文件就是这些字节。保存可信校验值可以发现后续变动。校验值无法证明文件来源。两部分都按内部资料保护，尤其要考虑容易猜测的短文本。

`io.vibeone.delivery.v1` 收录关联编号、审批历史、从零计数的验收条件、执行检查点、发布尝试、相关恢复事件和各阶段通过时的健康检查。前序环境的恢复编号保存在 `promotion.verification`，顶层恢复清单对应末次部署。证据原文与制品引用以摘要保存，另含已校验的 CI 包标识。详见[字段白名单](../../packages/contracts/evidence.ts)。

## 将业务问题写入需求

在 `requirement.create` 或 `requirement.update` 的 `value` 同级附上 `questions: ["是否包含历史归档订单？"]`。更新时仅追加。也可以通过 `requirement.ask` 的 `question` 补充一条。读取详情中的 `item.clarifications`，用 `requirement.answer` 提交 `questionId`、`outcome`（`answered`、`excluded`、`reopened`）与非空 `note`。每次编辑传入需求编号、最新版本和独立幂等键。已保留的问题必须答复或解释排除原因后才能确认需求。

## 查询关联需求

产品人员创建变更需求时可在 `requirement.create` 里加上 `"follows":{"id":"SHOP-1","version":14,"reason":"增加一个地区"}`。使用已确认原需求的当前版本。发生冲突时保留所选收件的待处理状态。项目成员可调用 `GET /api/projects/SHOP/requirements/SHOP-1/links?offset=0`，每页最多 40 条直接关系，原需求在前。`via` 区分范围变更 `scope` 和将跟进收件归入另一项需求的事件 `incident`。同一对需求之间可能有多个事件，按 `subject` 区分。新交付快照的可选 `follows` 字段仅保存原因的 SHA-256 摘要和原项引用。旧档案保持原样。

## 业务回复回流

[业务回复](source-replies.zh-CN.md)可将指定 GitHub 和 [GitLab](gitlab-replies.zh-CN.md) 工单评论以及飞书消息回复纳入人工核对。接收范围和对外回告策略分别设置。原消息待关联时，已核实的回复可先留在待处理列表中。

同时具备双向授权的飞书原消息可在需求定义阶段使用[逐题追问](feishu-questions.zh-CN.md)。发送前核对接收范围、题号与固定公开问法。可核实的直接回复会提供父问题供人工比对。

## 回告已核实的业务来源

管理员可在[接入配置](connections.zh-CN.md)为指定渠道开启「允许人工回告业务方」，默认关闭。先检查范围，在主机放置凭据并启用变更，再让业务方发送**新的**签名工单事件或来自官方客户端的聊天消息，关联到需求。历史导入、粘贴链接或其他企业均不能提供回告地址。撤掉授权后停止发送。

GitHub、GitLab 和 Jira Cloud 需按计划单独配置评论令牌引用 `feedback.token`，权限仅限读取指定工单和添加评论。Jira 使用限定范围的服务账号 API 令牌、`feedback.cloudId` 和准确的站点。飞书和钉钉在收件白名单内再指定 `feedback.conversations`，为应用开通发消息权限。飞书回复原消息，钉钉需填写 `feedback.robotCode` 并匹配群回调。启用前和客户确认成员范围与可见性。

产品或管理员在需求概览点「业务反馈」，选择原始去向并核对全文。只发送跟进编号和固定进度或澄清文案。每次都需重新确认。回执表示平台受理，请在测试渠道检查实际可见范围。遇到回执丢失先查服务商记录，再填写依据核对。核对操作本身不会发送消息。确认未发出或明确被拒后，仍适用于当前阶段的内容可再次确认重试，最多五次。结果不明时禁止重复外发。

## 核对仓库合并记录

在持续集成接入中开启「核对仓库合并记录」，填写大小写准确的 HTTPS 项目主页地址（去掉末尾的 `/` 或 `.git`）、数字编号、平台及受保护目标分支。在服务端主机单独提供 `quality.merge.token` 所指的只读令牌，授权读取 [GitHub 拉取请求](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request)或 [GitLab 项目接口](https://docs.gitlab.com/api/merge_requests/)。手工配置时可将以下对象放在 `quality` 中的 `merge` 字段。

```json
{
  "provider": "gitlab",
  "projectUrl": "https://code.example/shop/orders",
  "projectId": 640,
  "branch": "main",
  "token": "SHOP_MERGE_READ"
}
```

1. 在干净克隆中应用[已核对的补丁](workflow.zh-CN.md)。可在[评审机](review.zh-CN.md)核验并发起草稿。在同仓库内创建拉取请求或合并请求。标题以 `[SHOP-1]` 开头，用准确的需求编号替换示例。在仓库执行受保护分支的审批流程并合并。必需评审人、独立审批等规则在代码平台启用。

2. 可信 CI 从已合并的最终提交构建，向 `customData` 写入实际 `commit` 和数字 `change`（PR 编号或项目内 MR IID）。如开启执行器源码核对，还需传准确的 `tree`。若合并改变了源码树，应重新核对改动。跨仓库来源、未合并、未明确返回合并提交或目标分支不符均无法通过。GitLab 仅在没有合并提交时接受明确的压缩提交。

3. 在任务页展开构建检查，核对原始链接。只有最新收到的构建可以送审。重复投递使用同一事件编号，重新查询失败项需新的事件编号。交付快照记录平台、项目编号、合并编号与 JSON 数组 `[projectUrl, branch]` 的 SHA-256 摘要，排除令牌、标题和讨论。详见[核对规则](../design/delivery/merge.zh-CN.md)。

## 查看分工和需求前置分页

使用项目成员令牌及项目前缀 `/api/projects/{project}/`。OpenAPI 已列出两种响应，参数组合不合法时服务端拒绝。以 `total` 和 `offset + items.length` 判断是否需要下一页。

- [迭代分工](iteration-workload.zh-CN.md)使用 `GET iterations/{id}/workload?view=members` 或 `?view=tasks&owner=dev1`。调整参考上限须保留响应中的 `stamp`。未拆解需求不含 `task`。
- [前置依赖](requirement-dependencies.zh-CN.md)支持项目成员读取 `GET requirements/{id}/dependencies?view=history`。只有产品或管理员能在可编辑的需求上请求 `?view=candidates&q=export`。

管理员可用 `GET members` 读取角色与状态。`POST members` 需要启用本地邀请，不能改动固定身份。邀请和重置可能返回一次性邀请码。响应不得记录到日志、共享构建产物或 HTTP 缓存。按[安装手册](install.zh-CN.md)所述流程单独交给目标成员。
