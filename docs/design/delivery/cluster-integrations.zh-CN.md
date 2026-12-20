# Go 收件与项目订阅

[English](cluster-integrations.md) · [交付决策](../../adr/0002-delivery-platform.zh-CN.md) · [插件 SDK](../../../packages/plugin-sdk/src/events.ts)

## 范围与调研

分布式模式由 Go API 保存收件，独立的 Go 工作进程投递项目事件。保留决策 0002 的人工审批门槛。接入进程没有仓库、编码 SDK、模型通道或部署凭据。React 客户端展示收件队列。外部文本始终作为不可信数据处理。

参考 [River](https://github.com/riverqueue/river) 的[事务入队](https://riverqueue.com/docs/transactional-enqueueing)，把业务变更、审计与待发消息放入同一 PostgreSQL 事务。回滚时三者一起撤销，提交后其他进程才可领取。在分配队列任务时使用 [PostgreSQL 跳过锁定行](https://www.postgresql.org/docs/16/sql-select.html#SQL-FOR-UPDATE-SHARE)。普通收件与审计查询仍需看到已提交的数据，即使其他消费者正在工作。

## 收件契约

- API 在 `POST /api/hooks/{project}/intake` 验证项目专属机器凭据。每次接收一个类型为 `io.vibeone.intake.requested` 的[结构化 CloudEvent](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/bindings/http-protocol-binding.md)，包含作者、正文，可选来源与 HTTPS 链接。限制请求大小和字段长度，不访问消息中的链接。
- 在 `POST /api/hooks/{project}/github` 先对未经转换的字节核验 [GitHub Webhook 签名](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)，再解析内容。只接收配置仓库中新建和重新打开的工单，忽略拉取请求与已签名的探测消息。根据获准仓库和工单编号生成链接。
- 在项目与渠道内按 [CloudEvents 来源和事件 ID](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md#id) 或仓库与工单编号去重。沿用原有收件 ID 算法。多个副本通过数据库唯一约束竞争。首次写入新增待分拣项和一条审计记录，重复投递返回原 ID，保留已完成的分拣决定。只有项目成员能把收件转为需求。

## 投递与恢复

每个项目可以安装多个订阅插件。运维为每个获准的插件 ID 指定地址、签名密钥与[目录](../../../packages/contracts/catalog.ts)中的事件组。按审计类型第一个点之前的分组名精确匹配。同一审计事件为每个匹配的插件创建独立的投递记录，主键为项目、插件、事件 ID 三者的组合。工作进程只领取自身配置中对应项目和插件的任务。保存目标地址与事件策略的摘要和最小事件，只含标识符、序号与时间，排除描述、姓名、说明、链接与密钥。目标地址或允许的分组发生变化时，已有投递标记失败。移除项目后，其任务保留待运维核对。同一地址轮换密钥时使用工作进程的当前密钥。

1. 先获得并发名额，再用短事务中的 `FOR UPDATE SKIP LOCKED` 领取一条到期任务。写入新的租约标识、30 秒到期时间及尝试次数。网络调用前释放数据库资源。
2. 用 HTTPS 发送保存的原始字节，开发环境仅允许回环监听地址使用 HTTP。禁止跟随重定向。沿用插件 SDK 的 `X-VibeOne-Timestamp`、`X-VibeOne-Signature` 和固定的 `Idempotency-Key`。接收方核验时间和原始字节签名，按来源与 ID 去重。投递采用至少一次语义，可能乱序。
3. 收到 2xx 即完成。请求最长 12 秒。失败后分别等待 10 秒、1 分钟、5 分钟和 30 分钟后重试。第五次仍未完成则标记失败。只保存状态码或固定错误分类。
4. 写回时要求项目、插件、ID、有效租约与标识匹配。过期进程无法覆盖新尝试。停机时停止领取、取消请求并等待并发处理结束。未完成的租约到期后可恢复。远端接收成功后本地进程崩溃可能造成重发。

使用独立 PostgreSQL 模式和回环接收器，验证副本竞争、重复、跨项目与多插件事件、回滚、脱敏、重定向、超时、签名兼容、过期写回、租约恢复、有限重试、并发和停机。测试不访问真实厂商服务。
