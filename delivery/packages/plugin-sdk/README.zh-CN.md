# VibeOne 扩展 SDK 0.2

[English](README.md) · [项目接入指南](../../docs/guides/integration.zh-CN.md) · [接收示例](../../scripts/partner-lab.ts)

在交付模块根目录（`delivery/`）运行 `npm ci --ignore-scripts` 和 `npm run build:sdk`。这个私有 Node ESM 工作区导出 `@vibeone/plugin-sdk`。SDK 负责构建和验证消息，调用方负责传输、鉴权、持久化去重和业务处理。

## 工单与构建输入

```js
import { intakeRequested, buildFinished } from '@vibeone/plugin-sdk'

const ticket = intakeRequested({
  id: 'SUP-458', source: 'urn:example:support',
  subject: 'tickets/458', time: new Date().toISOString()
}, { author: 'Support', text: 'Mask phone numbers in order exports.' })

const report = buildFinished({
  id: 'orders-ci-55', source: 'https://ci.example/orders',
  subject: 'orders-build-55', time: new Date().toISOString()
}, 'pkg:oci/orders@sha256%3A' + 'c'.repeat(64), {
  requirement: 'SHOP-1', revision: 8, commit: '5'.repeat(40),
  checks: [{ name: 'unit', status: 'passed' }, { name: 'smoke', status: 'passed' }]
})
```

用真实事件标识、项目策略和证据替换示例值。将序列化对象以 `application/cloudevents+json` 分别发送到 `/api/hooks/SHOP/intake` 或 `/api/hooks/SHOP/builds`。两个入口使用不同的项目凭据。重试使用原始事件内容、时间和编号。

项目开启 `quality.requireRunnerTree` 后，在 `buildFinished` 最后一个参数中同时提供 `tree` 和 `commit`，两者均来自实际构建版本。辅助函数只封装传入的证据。见 [CI 配置说明](../../docs/guides/integration.zh-CN.md)。

开启 `quality.merge` 后，通过 `change` 提供数字形式的 GitHub 拉取请求编号或 GitLab 合并请求 IID，配合最终合并的 `commit`。仅相同投递重试可复用事件编号。见[合并核对](../../docs/design/delivery/merge.zh-CN.md)。

## 接收签名事件

`subscriptions[].events` 可配置 `requirement`、`intake`、`design`、`proposal`、`task`、`review`、`build`、`run`、`release`、`incident`、`probe`、`comment`、`iteration`。订阅接收精简 [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md)，含事件类型、主题、时间、可选人员编号、序号和可选需求编号。先验证原始字节，再解码并检查允许的来源和类型。

```js
import { verifyRequest, readDeployment, deploymentReceipt } from '@vibeone/plugin-sdk'

export function notification(raw, headers, subscriptionKey, allowedTypes) {
  if (!verifyRequest(raw, headers['x-vibeone-timestamp'],
    headers['x-vibeone-signature'], subscriptionKey)) throw Error('Invalid signature')
  const event = JSON.parse(raw.toString('utf8'))
  if (event.source !== '/vibeone/projects/SHOP' || !allowedTypes.has(event.type) ||
      event.id !== headers['idempotency-key']) throw Error('Unexpected event')
  return event
}

export function deployment(raw, headers, signingKey) {
  return readDeployment(raw, headers, { project: 'SHOP', environment: 'live', signingKey })
}

export function receiptFor(job, verifiedResult) {
  return deploymentReceipt(job, verifiedResult.success, verifiedResult.evidence)
}
```

使用原始 Buffer 和 Node 小写请求头。`X-VibeOne-Signature` 由 `sha256=` 和 HMAC-SHA256 十六进制摘要组成。签名原文依次为十进制时间戳、一个点、未改变的正文字节。`X-VibeOne-Timestamp` 使用 Unix 秒，容许五分钟偏差。各接收端分别使用至少 32 个字符的独立随机密钥。保持时钟同步。在处理前按来源与编号原子去重。可用 `signedRequest` 和 `event` 编写本地测试。

持久化接收记录后以 HTTP 2xx 确认订阅。失败后分别间隔 10 秒、1 分钟、5 分钟和 30 分钟重试。原目标配置未变时管理员可手工重试。发布使用不同端点和签名密钥。`readDeployment` 校验项目、环境、尝试与制品语义。先持久化尝试，再下发。用独立回执密钥将核实的结果发送到 `/api/hooks/SHOP/receipts/live`。结果不明时先向流水线核对。

`Scope` 支持逆序清理，`Registry` 在替换扩展时检查归属代次。交付服务不加载外部可执行插件或编码供应商扩展。[原桌面 SDK](https://github.com/qymlxin/VibeOne/tree/2820a8a/packages/plugin-sdk)。

对于[绑定镜像的 Kubernetes 发布](../../docs/design/delivery/kubernetes.zh-CN.md)，在接收端配置中指定可信 `image` 对象，包含 `namespace`、`deployment`、`uid`、`container`、`repository`、`package`。`readDeployment` 会逐项核对。即使签名有效，也会拒绝缺失、多余或不一致的映射。配置需独立维护，不得从来件推导。

[主机与网关发布](../../docs/guides/runtimes.zh-CN.md)使用接收器生成的可信 `runtime` 绑定。`readDeployment` 核对 `kind`、`name`、`scope`、`package` 和 `profile`。同一请求不能同时指定 `image` 和 `runtime`。禁止从收到的 CloudEvent 推导绑定。

### 迭代订阅

`incident` 组包含 `io.vibeone.incident.log`、`.handover`、`.review`、`.action` 和 `.followUp`。这些事件与运维跟进产生的 `io.vibeone.intake.received` 均省略 `data.actor`。个人提醒、处置说明、复盘结论、分工与期限留在项目内。

仅在明确选择 `iteration` 后发送 `io.vibeone.iteration.create`、`.update`、`.add`、`.move`、`.receive`、`.capacity` 和 `.close`。主题是迭代 UUID。`.capacity` 表示任务数参考上限有变，省略涉及的任务负责人、原上限、新上限、分工情况与原因。排入和移出时，`data.requirement` 指向一条需求。批量结转时，目标产生一次接收事件，来源每条未完成需求产生一次移出事件，随后记录来源结项。队列可能乱序投递。按项目内审计序号排序，按事件来源与编号去重。姓名、目标、排期详情与原因不会外发。订阅密钥没有项目报告读取权限。

## 分布式 App 扩展

分布式网页通过浏览器专用入口 `@vibeone/plugin-sdk/app` 引用[原 App 运行时](src/app.ts)，恢复 `defineApp`、按声明注册面板和命令、Hook、候选准备及代次替换。[宿主设计](../../docs/design/delivery/cluster-plugins.zh-CN.md) 将运维审查发布和网页管理分开。浏览器授权不包含桌面特权服务和编码引擎。0.3.1 服务继续独立支持事件订阅。
