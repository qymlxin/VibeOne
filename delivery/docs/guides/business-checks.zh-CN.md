# 生产交付的业务响应验收

[English](business-checks.md) · [接入配置](connections.zh-CN.md) · [运维](operations.zh-CN.md) · [设计](../design/delivery/business-checks.zh-CN.md)

每个生产环境须在自己的检查清单中列出至少一个同环境 HTTP 资源，并明确响应规则。适用于签名流水线、Kubernetes 镜像发布与受管运行时。创建计划前会核对整条晋级路径，已列出的检查项均须通过。数据库连通、主机状态或 HTTP 成功状态码都无法单独满足生产验收。非生产受管运行时也须配置独立的 HTTP 资源。

## 安全试用样例

在「集成与插件 → 配置接入 → 为新项目配置」输入 `CHECK`，导入[样例方案](../../deploy/examples/business-checks.connections.json)。核对 JSON 响应、定时巡检和签名生产环境三项变更。预览只连接工作台。也可以安装依赖后在交付模块根目录（`delivery/`）用新实例离线核对。新实例会写入私有所有者凭据。预计生成两项密钥引用，`issues` 和 `missing` 均为空。仅试算时到此为止。

```sh
D=.vibeone/check-review
F=deploy/examples/business-checks.connections.json
npm run -s instance:init -- --project CHECK --dir "$D" --name Orders --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## 在浏览器配置实际目标

1. 在「基础设施 → HTTP」填写稳定编号、负责人、环境及固定的只读业务地址。「发布与网关 → 接入向导」也提供相同的响应设置。自定义签名流水线须在环境检查项中加入该资源编号。部署前替换样例中的保留名称和地址。

2. 在「响应验证」选择「JSON 字段匹配」或「纯文本匹配」。业务端点应能在每次 GET 中安全核对实际业务状态。只填公开状态值，避免密钥、客户名称和编号。按需使用主机独立挂载的 Bearer 令牌。妥善保管接入方案和主机输出。

3. 点击「加入方案 → 核对方案」，逐项确认资源及密钥用途，下载接入方案。上线前配置独立的运维和评审身份，在隔离目标先验证下发、取证和回滚。

主机资源可按下列字段配置。纯文本规则写成 `"acceptance": { "kind": "text", "expected": "ok" }`。仅检查连通性时省略 `acceptance`，此模式保留 HTTP 2xx 即通过的行为。增加规则会改变资源指纹，旧结果随即失效。

```json
{
  "id": "orders-ready",
  "type": "http",
  "name": "Orders readiness",
  "environment": "live",
  "owner": "Platform",
  "url": "https://orders.example/readyz",
  "acceptance": {
    "kind": "json",
    "pointer": "/status",
    "expected": "UP"
  }
}
```

- JSON 字段路径以 `/` 开头，共 1 至 8 层。每层限英文字母、数字、点、下划线和横线，数组从 0 开始，如 `/orders/0/ready`。每段最多 64 位，总长最多 200 位。拒绝保留属性、指针转义语法及通配符。按类型精确匹配区分大小写的字符串、布尔值 `true` 或 `false`、十进制 32 位有符号整数。

- 字符串和纯文本均限 1 至 64 位，以英文字母或数字开头，可含点、下划线、冒号及横线。纯文本允许末尾一次 LF 或 CRLF 换行。拒绝重复 JSON 字段和超过 32 层的嵌套。

## 在主机核对和启用

替换为实际项目、目录及下载的方案。选择独立于发布、状态查询路径和 Kubernetes 控制面的专用 HTTPS 地址。本机应用可使用回环 HTTP。禁用缓存和重定向，地址不得包含凭据、查询参数和片段。限制工作台仅访问获准服务并开启 TLS 验证。

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- inventory --dir "$D" --project SHOP
npm run -s connections -- plan --dir "$D" --from "$F"
```

核对目标和 `policies[].after`。对照私有申请检查 `acceptance`、`ruleDigest` 和完整 `resourceRevision`，按提示的名称提供缺失凭据。按[离线启用流程](connections.zh-CN.md)备份、核对活跃发布并停工作台。确认 `issues` 和 `missing` 均为空，将 `REVIEWED_DIGEST` 替换成逐项核对后的精确摘要。

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run -s instance:check -- --dir "$D"
```

按[运维指南](operations.zh-CN.md)重启工作台或更新部署挂载，通过密钥管理器将分别生成的签名密钥和回执密钥提供给流水线。禁止通过聊天、命令参数或接入方案传递密钥。

## 升级在用项目

既有配置在主动编辑前保留原指纹。通过生产自检和「资源目录」识别仅连通性检查。无关的配置变更仍可继续。活跃发布期间保留原批准环境和凭据。

| 当前状态 | 操作 |
| --- | --- |
| 无活跃发布 | 在「基础设施 → HTTP」对已有检查编号选择「替换」，重新填写地址、负责人、凭据选项和响应规则。也可在同一方案新增 HTTP 检查并更新签名环境的检查项。 |
| 待审批或已批准 | 下发前由评审员选择「退回开发」。仍受保护的晋级路径须先退回。启用后重新构建并走正常评审。 |
| 已排队且从未发送 | 配置与授权仍匹配且缺少验收规则的待发部署会在发送前由系统撤销，单独审计及归档，不产生流水线回执。请核对发布记录。如晋级路径仍受保护，先退回开发再修改。 |
| 发送中、等待回执或结果未决 | 按部署尝试编号核对外部流水线，由该流水线提供经鉴权的回执。避免再次下发。失败时申请独立审批回滚到原目标。 |
| 升级前已部署成功且仍在观察 | 使用下列一次性流程。始终保留单独审批回滚。 |
| 已完成交付 | 原交付档案仍可读取。新计划前补齐环境的长期验收规则。 |

### 为在运行的旧版本补充证据

1. 对已有签名成功部署回执且路径不变的旧生产计划，在同一环境使用**新编号**新增 HTTP 业务检查。保持环境和原必检项不变，只核对并启用新资源。记录 `policies[].after.resourceRevision`，私下与评审员核对地址和规则。

2. 由原申请人、下发人以外的评审员打开「发布与运维 → 审批补充检查」。核对部署尝试、环境、资源编号和完整指纹，填写审批依据，勾选核对后一次批准。过期指纹、错误尝试或无关资源会被拒绝。观察期内已批准的补充资源受保护。

3. 批准后重新检查全部原检查项和新检查项。处理关联事件后再次验证。业务异常时独立申请回滚。通过后选择「确认交付 → 查看档案 → 下载 JSON」。审批记录、依据摘要及资源证据按本次尝试归档。交付后将新编号加入环境长期清单，或升级原有检查编号。下一次发布不会继承本次补充审批。

## 解读结果和复验

选择「立即检查」，也可通过已认证会话携带 `{}` 调用 `POST /api/projects/CHECK/probes/orders-ready`。服务端只执行已配置的 GET。要求完整 HTTP 200 响应，`Date` 与工作台时钟相差不超过五分钟，`Age` 缺省或为 0，七秒内返回，UTF-8 内容不超过 64 KiB。按规则使用 `application/json`、以 `+json` 结尾的 JSON 媒体类型或 `text/plain`。值不匹配或服务报错判为异常。字段缺失、格式错误、访问被拒、时间过期、结果不完整或超时判为未知。两种情况均无法交付。

定时巡检可创建或恢复事件。发布证据须取自回执、补充审批及最近一次关联事件恢复之后的手动成功检查，有效期十分钟。归档业务证据包含匹配方式、HTTP 200 状态码和资源指纹。响应正文、私有地址、字段、期望值及凭据不进入归档。完成构建及浏览器依赖安装后可用以下命令本地复验。

```sh
npm run verify:integrations
node --experimental-strip-types --test tests/business-*.test.ts
npm run test:ui -- e2e/business.spec.ts
```
