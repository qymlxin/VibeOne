# Host v1 契约

[English 与逐字段定义](host-v1.md) · [决策](../../adr/0004-chat-hosts.zh-CN.md)

Rust Host 的[专用桌面模式](desktop-grants.zh-CN.md)使用临时凭据，禁止设备接入。先检查匹配的回执。新发送或派发缺少本次授权或所选能力时返回 HTTP 412，不入队、不占用幂等键。独立 Host 不受此限制。

两个 Host 共享相同 JSON 结构。时间是 UTC 毫秒，键名使用 camelCase。CHAT_CONFIG 指向含 users、projects 的配置文件。成员与节点密钥独立，使用环境变量名引用，最少 32 个 ASCII 字符。CHAT_LISTEN 默认 127.0.0.1:4320，CHAT_ORIGIN 用于检查 Host 与来源。只在回环使用明文，禁止跨域，CHAT_WEB 提供静态入口及资源。Rust 的 vibeone-local 使用 CHAT_DB 指定 SQLite 文件，Go 的 cmd/chat-host 使用 CHAT_DATABASE_URL 指定 PostgreSQL，启动前完成迁移。健康检查 GET /healthz。

GET /v1/me 提供用户、Host 类型和可用项目。Bearer 用户密钥只保存在浏览器内存。项目路径 /v1/projects/{project} 下的 GET /space 返回 Agent、会话、执行引擎及[节点输入选项](node-options.zh-CN.md)。仅显示已配置且距最近有效轮询、心跳或完成回执不足 45 秒的引擎和选项。新版 Host 的 inputs 始终是 ["effort","jpeg"] 按此顺序排列的子集。空数组表示没有已确认的可选输入，旧版 Host 缺少该字段表示未知。GET /sessions/{id} 返回最后 40 轮，before 按序号向前翻页，每页最多 100 轮，页内升序。POST /commands 修改状态，带 UUID 幂等键，按项目和成员隔离，重复请求返回原编号，载荷不同返回 409。拒绝未知字段与超限输入。错误只返回 code 和 message，日志不含凭据或正文。

每个项目初始化固定 Codex 管家。admin 管理 Agent，member 与 admin 可管理共享会话，viewer 只读。支持 Agent 增改删、1 至 8 人会话、新建、重命名、置顶、归档、暂停、恢复、重置、发送和取消。不能删除被引用的成员或编辑活动成员。名称、职责、标题、消息分别至多 64、2048、240、32000 字节，不能为空。会话首位成员负责默认回复，允许明确指定组员。每个会话至多 20 条排队消息，断线可排队，有未完成工作不能归档或重置。重置清除 SDK 上下文并保留本地历史。切换接入端后读取同一份记录。

[成员和队列操作](roster.zh-CN.md)仅适用于未归档的会话。session.members {id,previous:string[],agentIds:string[]} 在空闲时核对完整的旧顺序，有历史的成员须保留。session.clear {id,turnCount:number} 核对轮次总数，只取消排队消息，保留历史、当前执行与暂停状态。过期请求返回 409。

节点通过 /v1/nodes/{project} 下的 poll、heartbeat 和 finish 提交 POST 请求，只使用该项目的节点凭据。poll 上报一至两个不重复的引擎，可选的 inputs 允许 effort、jpeg 中的一种或两种，禁止重复。省略 inputs 会清除旧声明，需要未声明选项的任务继续排队。每个项目一次领取一条，按就绪顺序领取，同会话不得插队。同一节点保持稳定身份，按项目、会话和成员隔离 SDK 上下文。租约 60 秒、至少 32 字节随机数。心跳以完整快照更新回答和步骤。回答限 128 KiB，最多 80 条步骤，每条 1024 字节。取消优先于迟到的成功，失败、中断及取消正在执行的工作会暂停后续队列。过期不得自动重复执行。凭据、SDK 标识和租约不返回用户。精确字段、错误码及配置样例与英文接口表共用。

## 其他路由与带核对条件的命令

保留已有 v1 文本客户端的基础契约。下列操作沿用原身份认证和隔离规则，单独声明身份的接口除外。下表中的用户命令沿用同一项目事务和回执机制。

| 操作 | 条件 |
| --- | --- |
| `GET /v1/me/activity/{filter}/{page}` | [首页](overview.zh-CN.md)只查询当前授权项目，从第 0 页起，每页 24 个会话。 |
| `POST /v1/projects/{project}/lookup` | [只读检索](lookup.zh-CN.md)使用核对过来源的请求正文，无写入回执。 |
| `GET /v1/projects/{project}/resources/{kind}/{id}` | [队列、图片、资料库和归档](operations.zh-CN.md)、[个人待办](decisions.zh-CN.md)及[有限的用量汇总](insights.zh-CN.md)分别校验可见范围。 |
| `GET /v1/projects/{project}/resources/records/{collection}` 和 `record.save` | [项目记录](../../adr/0006-one-workspace.zh-CN.md)复用项目授权与回执。按集合读，每次保存须核对上次修订。配对设备和节点凭据不能访问。 |
| `team.create` | [管理员](teams.zh-CN.md)提交标题与已核对的成员，角色与会话一次性创建。 |
| `turn.dispatch`、`turn.revise`、`session.order` | [指派与队列](operations.zh-CN.md)支持可选输入、比对原正文和核对完整等待列表。轮次可包含 `dispatch` 元数据。 |
| `turn.respond` | [单次回调](decisions.zh-CN.md)。对应心跳可携带请求或收到决定，节点执行前必须先检查取消。 |
| `session.delete` | [永久删除归档](retention.zh-CN.md)需要管理员权限，核对 ID、标题、最后更新时间和轮次数。 |
| `/v1/personal/projects` | [个人模式](personal-projects.zh-CN.md)在 `GET /v1/me` 声明 `personalProjects: true`。显式配置的 Host 不开放此管理接口。 |
| `/v1/projects/{project}/devices` 和 `/v1/devices/...` | [配对与撤销](devices.zh-CN.md)有独立的一次性验证码、期限和 Device 认证方式。该流程不会为配对设备授予主账号凭证或命令权限。 |

两种实现都运行 [HTTP 样例](../../../scripts/chat-contract.mjs)和[工作台契约](../../../scripts/chat-workbench-contract.mjs)。拒绝未知选项，没有声明就视为尚未协商可选输入。
