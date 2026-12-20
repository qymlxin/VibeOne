# 升级前检查 Jira Cloud 收件

[English](jira-visibility.md) · [配置接入](connections.zh-CN.md) · [客户联调](integration.zh-CN.md) · [设计与依据](../design/delivery/jira-visibility.zh-CN.md)

**升级前请为每条 Jira 接入路径检查真实、经授权的建单样本。** 旧版本可能接收缺少 `issue.fields.security` 的工单。新版要求匹配的新工单显式携带 JSON `null`。缺少该字段时返回 `422 jira_security_missing`，不入库。已有项目配置、凭据和历史收件保持不变。历史摘要无法用来重新核实当时的权限。

## 1. 确认读者范围和路由

1. 确认 VibeOne 项目全体成员都获准阅读该 Jira 项目的内容，使用独立 Jira 项目，并单独核实[工单安全级别](https://support.atlassian.com/jira-cloud-administration/docs/grant-users-access-to-security-levels-in-a-work-item-security-scheme/)。标签与空安全级别均无法证明读者范围。请避开权限混杂的项目及含私密请求的服务台。
2. 核对[项目配置](../../deploy/examples/project.json)。站点填写全小写的 `https://example.atlassian.net` 形式，末尾不带斜杠。数字项目 ID 使用 1 至 20 位正整数字符串，项目键为 2 至 32 位大写英文字母、数字或下划线，以字母开头。标签为 1 至 100 位英文字母、数字、点、下划线或短横线。
3. 为 `/api/hooks/SHOP/jira` 设置独立的[签名管理员 Webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/)，地址中的 `SHOP` 使用 VibeOne 项目编号。只订阅 `jira:issue_created`，启用正文，用 `project = SHOP` 等 JQL 限定 Jira 项目，建单时就带上配置的标签。保留原始 JSON 字节和 `X-Hub-Signature`，使用独立的至少 32 位随机密钥。

## 2. 在本机离线自检

在新版源码目录中操作，需要已安装依赖以及 Node.js 22.18 或更高版本。已配置 Jira 的项目管理员也可以在「集成与插件 → Jira Cloud → 升级前核对收件条件」查看命令。先运行仓库示例，预期状态为 `compatible`，退出码为 `0`。

```sh
npm run --silent jira:check -- --dir deploy/examples --project SHOP --sample deploy/examples/jira.json
```

在受保护目录准备有代表性、获准使用的建单样本，优先选用配置相同的授权沙箱。每个文件仅保存一份 UTF-8 JSON 正文，不含请求头。请勿上传样本或将其提交到仓库。将 `INSTANCE` 设为含有 `project.json` 的目录，配置文件不超过 8 MiB。`EVENT` 和 `SECOND` 分别指向本机样本文件。`SHOP` 替换为 VibeOne 项目编号，可与 Jira 项目键不同。指定 1 至 32 个 `--sample`，每个不超过 512 KiB，使用无链接的普通文件。按保留策略清理样本。

```sh
npm run --silent jira:check -- --dir "$INSTANCE" --project SHOP --sample "$EVENT" --sample "$SECOND"
```

自检读取指定项目的接入配置，按参数顺序从 `1` 开始编号，结果只列出统计、序号和状态。不会解析密钥引用、访问 Jira、写入收件或打开数据库。自检无法核实签名、实际投递或权限。

| 状态                                      | 处理方式                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `compatible`                              | 另行核查真实投递和读者授权。                                                                                 |
| `security_missing`                        | 暂停该入口，按第 3 步处理。                                                                                  |
| `restricted`                              | 保持不接收。只有 JSON `null` 符合条件，字符串 `"null"` 也会跳过。                                            |
| `outside_scope`                           | 核对站点、数字项目 ID、项目键、工单键和 `self` 地址末尾的 `/rest/api/2/issue/ID` 或 `/rest/api/3/issue/ID`。 |
| `label_missing`、`other_event`            | 核实建单时的标签和事件订阅。更新及评论都会跳过。                                                             |
| `invalid_event`、`oversize`、`unreadable` | 检查 UTF-8 JSON 结构、正文大小和本机文件读取权限。                                                           |

退出码 `0` 表示全部样本匹配，`1` 表示存在需核对的样本，含预期排除的情况。`2` 表示命令参数（`usage`）、本机项目配置（`configuration`）有误，或 Jira 绑定缺失、无效或不唯一（`binding`）。

## 3. 处理缺失字段并核对收件

核对签名管理员 Webhook 已包含工单正文，代理没有过滤字段，再用一张全新的带标签工单检查。上述设置无法保证 Jira 会输出空安全级别。若仍无 `security` 或无法取得经授权的样本，请停用原生 Webhook，在上游保留待处理工单，改用下方获准的接入方式。请勿补写 `null`、对改写的内容重新签名或降低 Jira 的访问限制。

切换时把上游符合条件的建单清单与「收件箱 → Jira」逐条核对。入口监测响应码，避免记录请求头、标识和正文。`401` 表示验签失败，`403` 表示目标不符。[Atlassian 重试策略](https://developer.atlassian.com/cloud/jira/platform/webhooks/)没有列出 `422`，请勿依赖自动重投。跳过的工单也可能返回成功并带有 `ignored: true`。同一 Jira 站点、项目 ID 和工单 ID 的有效重试保留首次收件。

由获授权人员逐条审核允许全项目阅读的摘要和可选链接。补录前检查是否已有收件，每条只走一个渠道。不同渠道不共享去重键。下列两种方式均不会绑定 Jira 会话，也不会授予 Jira 回告权限。

通过 **CloudEvents 1.0** 补录时，使用能在提交正文前执行授权检查的受信服务，参照[首张工单示例](integration.zh-CN.md)向 `POST /api/hooks/SHOP/intake` 提交。设置 `Content-Type: application/cloudevents+json`，使用该项目独立的 `intakeKey` 作为 Bearer 令牌。重试时保持 `source` 和 `id` 不变。请勿转发原始 Webhook。

```json
{
  "specversion": "1.0",
  "type": "io.vibeone.intake.requested",
  "source": "urn:helpdesk:approved",
  "id": "export-219",
  "data": {
    "author": "Support",
    "origin": "Review 219",
    "text": "Approved refund fields",
    "url": "https://example.atlassian.net/browse/SHOP-217"
  }
}
```

**人工录入**时选择「收件箱 → 录入消息」。也可以使用获授权的项目成员身份调用 `POST /api/projects/SHOP/commands`，每次新录入指定唯一 `Idempotency-Key`，重试相同命令时沿用原值。

```json
{ "type": "intake.add", "text": "Approved separate request", "origin": "Review 220" }
```

## 暂不接收评论的原因

[Jira Cloud v3 契约](https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json)中 `Comment.visibility` 为可选字段，也没有标明父评论的字段。[子评论会继承父评论的可见范围](https://community.developer.atlassian.com/t/important-update-restriction-on-changing-child-comment-visibility-in-jira-cloud/91548)。`jsdPublic` 涉及服务台受众，无法确认 Jira 组或角色权限。验签成功、服务账号可读仍无法确认项目全员可读。Jira 评论不进入[业务回复](source-replies.zh-CN.md)，已有人工回告仍需单独授权。

## 无 Jira 凭据的本机演练

```sh
npm run verify:jira
npm run build
npm run test:ui -- e2e/jira-visibility.spec.ts
npm run verify:integrations
```

需要已配置的 Playwright 浏览器。演练使用本机样本、模拟签名与回环服务，无法核实真实租户的负载、权限或投递行为。
