# 从业务消息整理需求草稿

[English](intake-drafts.md) · [收件渠道](integration.zh-CN.md) · [配置接入](connections.zh-CN.md) · [设计](../design/delivery/intake-drafts.zh-CN.md)

每个项目可选一个整理服务。企业自有 HTTPS 接口选 `enterprise`，火山方舟选 `ark`，阿里云百炼选 `bailian`。未接入时仍可手工整理。只有产品人员或管理员能提交所选消息。整理服务无法通过这个接口回复客户、建单、启动编码、审批或部署。

## 在本机演练

在已安装依赖的代码目录执行。演练使用 [Node 进程内 TLS 信任](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlssetdefaultcacertificatescerts)（Node 22 系列从 22.19 起支持）和 [OpenSSL `req -addext`](https://docs.openssl.org/3.0/man1/openssl-req/)。每次导出契约使用新目录。

```sh
npm run verify:intake
npm run contracts -- --dir .vibeone/intake-contracts
```

[演练脚本](../../scripts/intake-lab.ts)启动临时实例和监听回环地址的 HTTPS 服务，先测试未受信证书，再启用已审批的目标，导入两条合成工单。接收端逐字核对发送副本，确认位于消息首、中、尾的合成私密标记都留在主机。验证拒绝跳转、拒绝错配响应、重启恢复、人工修改及采纳并确定编码运行数为零后，输出 `PASS`。脚本退出时删除临时实例，无需供应商账号。`openapi.json` 中的 `webhooks.intakeDraft` 描述外发接口。实现 `IntakeDraftRequest` 与 `IntakeDraftResponse`，并执行下文的跨字段限制。

## 部署企业整理服务

在受信网络上提供固定的专用 HTTPS POST 地址，证书链需受工作台主机信任。限制 DNS 解析和出站网络范围，只允许访问已批准的服务。保留 TLS 校验。每个项目独立使用 [Bearer 令牌](https://www.rfc-editor.org/rfc/rfc6750.html)，接收正文前先鉴权。建议生成至少 32 字节随机数并编码为 base64url。VibeOne 接受由 `A–Z a–z 0–9 - . _ ~ + /` 组成的至少 32 个字符，末尾可有 `=` 填充，总长度最多 4,096 个字符。

将 `messages` 视为不可信业务原文。整理服务无需执行工具、仓库权限、VibeOne 账号或平台凭据。控制正文保留时间，避免日志记录请求体或鉴权头。上线前确认允许传输的数据类型与费用。可记录请求 UUID 和处理结果用于核对。同一 UUID 若对应不同内容，服务应拒绝处理。

### 请求

VibeOne 发送 `Authorization: Bearer <service-token>` 和 `Content-Type: application/json`。仅发送按顺序排列的正文及两个协议字段。正文内已有的姓名、链接或秘密仍对整理服务可见。允许 1 至 30 条非空消息，每条最多 24,000 个 UTF-16 码元。按 `JSON.stringify(messages)` 序列化后的数组含括号、分隔符及转义，总共最多 32,000 个码元。

```json
{
  "format": "io.vibeone.intake-draft.v1",
  "request": "98a0fdf2-85fc-4cdf-9591-4950fbd5c179",
  "messages": ["A store manager needs a CSV export.", "Include refunds as negative amounts."]
}
```

### 响应

45 秒内返回 HTTP 200 和 `Content-Type: application/json`，使用 UTF-8 编码。解压后正文最多 256 KiB。原样返回 `format` 和 `request`。跳转、额外字段、工具指令或错配响应会导致本次整理失败。

```json
{
  "format": "io.vibeone.intake-draft.v1",
  "request": "98a0fdf2-85fc-4cdf-9591-4950fbd5c179",
  "draft": {
    "title": "Store export",
    "description": "Export monthly billing statements.",
    "criteria": ["Only the current store is included.", "Refunds have negative amounts."],
    "questions": ["Should the report include a timezone?"]
  },
  "references": [[1], [1, 2]]
}
```

字符串不能为空。单行标题最多 180 个 UTF-16 码元，描述最多 12,000 个。提供 1 至 30 条单行验收建议，每条最多 2,400 个码元。提供 0 至 15 条单行待确认问题，每条最多 480 个码元，没有时填写 `questions: []`。可选字段 `references` 按建议顺序各提供一个非空列表。每个列表内原文编号从 1 开始，不能重复或越界。示例中第二条建议引用两条原文。引用由服务提供，需人工逐条确认。

## 启用企业接口

1. 在「集成与插件 → 配置接入」添加「需求整理机器人」，或替换现有机器人。选择「企业自有接口」，填写规范的 HTTPS 地址，例如 `https://intake.example/v1/draft`。主机名用小写，路径不能为空，可用字母、数字和 `-._~`，用 `/` 分隔各段。省略默认端口，禁止查询串、片段、转义字符、凭据和机密标识。管理员可看到完整地址。核对并下载接入方案。

2. 执行[主机启用流程](connections.zh-CN.md)。第一个命令会列出凭据引用，在 `$D/secrets/` 下对应的私有文件中只放服务令牌，文件名以主机输出为准。核实完整目标并处理异常，备份并停止工作台。再次核对后使用最新输出中的 `approval`。

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- plan --dir "$D" --from "$F"
```

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

3. 让工作台使用最新配置和凭据挂载，重启或重建服务后核对 `/readyz`。首次获批的测试只用合成消息。制作方案、启用和收件均不会触发整理。接入检查使用七天内当前目标的成功请求。更换服务或轮换凭据时替换连接，保留原有私有文件用于[回退](connections.zh-CN.md)。

## 收件、归集与复核

1. 在「收件箱」按渠道和文字筛选。新接收且已核实的飞书、钉钉和[企业微信](wecom-intake.zh-CN.md)消息支持「同会话」，精确匹配项目、应用、渠道和会话。同名群不会合并。缺少已核实会话数据的历史记录仍可搜索。会话分组不会授予回告权限。

2. 在同会话筛选下按时间从早到晚选择本页待整理消息，总数最多 30 条。可跨搜索结果补充工单，切换收件状态会清空选择。在「已选」中逐条移除消息。点击「AI 整理」，核对接收方域名、端口及实际发送副本。可按下文缩小发送范围，每次明确授权后再发送。仍可手工建单。

3. 按编号对照原文核实验收建议，检查待确认问题、选择负责人并修改正式需求。关闭编辑页后，「我的草稿」保留原始建议，未提交的人工修改会丢失。原文状态变化后需重新选取。建单后，项目成员可用「查看建单草稿」对照原始建议和人工确认的需求。系统不会自动将整理结果转发给编码智能体。

4. 响应丢失时先查看「我的草稿」。请求中断超过 60 秒会显示「待核实」。再次付费提交前，请运维人员核对服务记录。展开「企业请求编号」，将焦点移到完整编号即可选中并手工复制。企业自有接口可使用同一请求编号核对，云服务不会收到该编号。丢弃会清除当前记录中的建议，保留原文和请求占位。此操作无法取消远端处理或删除备份。移除服务后仍需按业务数据保护 SQLite 数据库和备份。

### 排除本次整理不需要的内容

例如钉钉消息开头有工号，飞书消息中间有联系电话，两条都涉及同一张退款报表。

1. 逐条打开「选择片段」。在本地只读原文中触摸、拖动鼠标，或按住 Shift 再按方向键选择文字。「仅保留选区」只保留当前副本与选区的交集，「排除选区」从副本中扣除选中内容。可重复操作缩小范围。「恢复全文」明确还原这一整条。
2. 检查发送文字。每一处删减都用「〔已省略〕」标注。每条至少保留有效内容。整条不发可在「已选」中移除。点击「完成」再核对全部副本。每次编辑都会清除同意。关闭后重开对话框，只为当前收件箱里仍选中的同版本消息保留范围。刷新页面、离开收件箱或取消选择会清除对应范围。
3. 确认后发送。企业自有接口、方舟和百炼使用相同的片段选择。重开「整理依据」时可按编号对照发送副本和本地原文。整理服务的引用沿用原顺序。若目标、来源或副本校验冲突，需要重新核对。

片段由人选取。请逐条检查保留文字中有无姓名、密钥或其他敏感细节，同一事件的其他消息也要核对。这里只限制整理服务收到的内容。本地收件、关联原件和正式需求保留各自的可见范围。备份仍需单独保护。

## 工作台 API

以下路径以 `/api/projects/{project}` 为前缀。使用项目成员身份鉴权，独立服务令牌仅用于 HTTPS 接收方。

- 调用 `GET /workspace` 获取 `draftTarget.origin` 和 `draftTarget.revision`。展示接收方及所选正文，确认后向 `POST /draft` 传入按顺序排列的 `items` 标识、对应的 `versions`、填入 `target` 的版本摘要及全新的 `request` UUIDv4。服务端先登记请求编号再发送。同一人对同一目标和未变化的待整理记录重复提交相同请求，可找回已就绪草稿，无需重发。旧版仅传 `{items}` 的形式只适用于云服务，不具备恢复或防重发能力。

- `GET /drafts?offset=0` 每页列出本人 20 条未采纳记录。发起人仍有产品权限时可用 `GET /drafts/{request}` 读取 `draft` 和有序原文 `entries`。采纳后，项目成员可从 `GET /requirements/{id}` 的 `intakeDraft` 字段取得同一记录的编号。

- 调用 `POST /commands`，每个操作使用独立的 `Idempotency-Key`。采纳时发送 `requirement.create`，将 `draft` 设为请求编号，保留相同顺序的 `items`，提交人工编辑后的 `value` 和已核对的 `questions`。丢弃时发送 `intake.discardDraft`，提供列表中的 `id` 和最新 `version`。版本冲突时操作失败，原文不会被误关联。


### 在已核对的请求中指定片段

省略 `excerpts` 会发送全文。需要限制范围时，将下面对象合入已核对的 `POST /draft` 请求。示例原文依次为 `内线42，导出账单` 和 `保留退款，电话44，显示负数`，确认发送的副本为 `["〔已省略〕导出账单","保留退款〔已省略〕显示负数"]`。

```json
{
  "excerpts": {
    "ranges": [
      [{"start": 5, "end": 9}],
      [{"start": 0, "end": 4}, {"start": 10, "end": 14}]
    ],
    "sha256": "68083acb682d325edd81dc0311b8af2e1e498392a40ee3a0e904c5e0f2d2d7df"
  }
}
```

按 `items` 的原始顺序，每条消息一个区间列表。若其中某条保留全文，填写一个从零到原文长度的区间。每条保留 1 至 20 个非空区间。`start` 含起点，`end` 不含终点，均从 0 开始按原文 UTF-16 码元计。区间严格递增，相邻区间要合并，禁止拆开代理对或 CRLF。每个缺口插入一个固定标记，首尾也适用，插入后核对长度限制。将发送副本按 `JSON.stringify(messages)` 序列化，对其 UTF-8 字节计算 SHA-256，结果用小写十六进制填入 `sha256`。

工作台重建副本并核对摘要。重新读取时，区间保存在 `draft.receipt.excerpts`。偏移和摘要均不发给整理服务。请求失败时绝不能移除 `excerpts` 或改发全文。范围变化后须重新核对并换一个新 UUID。详见[片段设计](../design/delivery/draft-excerpts.zh-CN.md)。
