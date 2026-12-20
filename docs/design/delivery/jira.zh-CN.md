# Jira Cloud 收件与按来源筛选

[Jira Cloud Webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/) 提供带密钥的管理员 Webhook、WebSub 形式的 `X-Hub-Signature` 和 `jira:issue_created` 事件。[Sentry 的 Jira 集成](https://github.com/getsentry/sentry/blob/master/src/sentry/integrations/jira/integration.py) 管理项目映射与外部工单标识。VibeOne 每个项目显式绑定一个 Jira 来源，只收首次创建事件，先进入收件分拣。该接口不能回写、授予权限、直接建任务或调用 AI。

## 信任边界和数据最小化

使用独立的管理员 Webhook，并选定全体 VibeOne 项目成员均可查看的 Jira 项目。仅订阅创建事件并用 JQL 限定来源项目。创建时，签名负载必须已有指定分流标签。标签只参与分流，不能授予访问权。要求 `issue.fields.security` 显式为 `null`，跳过受限工单。项目与标签匹配的建单事件缺少该字段时返回 `422 jira_security_missing`。请先完成[升级前自检](../../guides/jira-visibility.zh-CN.md)，避免用于权限混杂的项目或含私密工单的服务台。

`POST /api/hooks/:project/jira` 验证 `X-Hub-Signature` 对原始 JSON 字节提供的 HMAC SHA-256。每个项目配置独立密钥引用、规范 HTTPS `<site>.atlassian.net` 地址、数字项目 ID、大写项目键和一个标签。核对签名中工单的 `self`（`/rest/api/2/issue/ID` 或 `/rest/api/3/issue/ID`）、项目、编号前缀和 ID。拒绝绑定不符的请求。其他事件类型、缺标签或有限制的工单只确认收到，不记正文。按站点、项目 ID 和工单 ID 去重，编号改变也保留第一次收件。签名不能证明时效，重放不能重新处理需求。

展示工单编号、事件操作者的显示名称或 Jira 来源、摘要与限长纯文本。针对 [Atlassian 文档格式](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) 第 1 版限制遍历规模，仅提取文本节点、换行与段落。跳过卡片、身份、格式标记、媒体、属性中的链接和附件。普通字符串按纯文本显示。用配置站点和工单编号生成 `/browse/KEY-123`，不请求其中的 URL。原始负载、账号 ID、自定义字段、评论和密钥不落库。

## 界面与原型

在集成页加入 Jira Cloud 行，展示配置状态和项目键。在收件状态筛选旁放有标签的原生来源下拉框，手机上允许换行，搜索框位于下方。默认全部来源，仅收件查询传 `source`。先按状态、来源和文本取交集，再计数和分页。接入停用后仍可筛选历史消息。切换来源或文字搜索保留勾选项，支持跨来源合并。切换收件状态清空选择。显示已选总数、预览和取消选择入口。复用列表加载、失败重试和空状态，空结果提供清除筛选入口。

实现前在 Chrome 验证交互原型。检查键盘选择 Jira 和飞书、空结果恢复、合并草稿、明暗主题及宽窄屏。用本地测试校验签名、中文字符、跨页筛选、重复投递、可见信息范围及失败分支，无需厂商凭据。

Chrome 原型通过。已检查 320 像素深色 Jira 勾选与 900 像素浅色混合勾选。七种宽度的走查覆盖键盘操作、空结果、焦点恢复和合并草稿。
