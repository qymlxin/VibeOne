# Jira Cloud 可见范围与升级自检

[English](jira-visibility.md) · [升级指南](../../guides/jira-visibility.zh-CN.md) · [原工单收件](jira.zh-CN.md) · [业务回复](source-replies.zh-CN.md)

## 暂不接收评论的原因

[管理员 Webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/)支持 `comment_created` 和签名负载。签名可核对收到的原始字节，无法证明有权读取评论的账号还可以向整个 VibeOne 项目分发正文。[Mattermost 的 Jira 集成](https://github.com/mattermost/mattermost-plugin-jira/issues/626)也记录了事件中可见范围证据不足的问题。

[Jira v3 评论接口](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/)核对调用者权限。读取账号能看到正文无法证明目标项目中所有人可见。当前[官方 v3 OpenAPI](https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json) 的 `Comment` 结构未要求提供可见范围，也未标出父评论。[子评论继承父评论限制](https://community.developer.atlassian.com/t/important-update-restriction-on-changing-child-comment-visibility-in-jira-cloud/91548)。缺少限制字段无法证明这是无限制的顶层留言。`jsdPublic` 描述服务台可见性，在普通 Jira 项目中也可能默认是 `true`。[服务台请求评论](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/)还有自己的客户范围，与 Jira 群组或角色限制不同。

所有 Jira 评论均不进入收件和业务回复，包括看似公开的样例。不能根据候选工单或账号编号、姓名、标签、服务账号可读、元数据缺失或粘贴链接推定授权。不新增读取凭据、订阅、查询或外发。保留既有单独授权的人工回告。未来须有正式协议能确认原始工单、人员、项目范围、当前生效的访问限制、公开范围和未改变的评论类型，才重新评估。

## 修复已复现的创建事件问题

旧条件 `security != null` 会放行带标签且省略 `issue.fields.security` 的签名建单事件。删除合成样例中的字段并重新签名后已复现。[Jira 工单安全级别](https://support.atlassian.com/jira-cloud-administration/docs/grant-users-access-to-security-levels-in-a-work-item-security-scheme/)可能排除原本可访问项目的成员。收件契约仅接受渠道明确提供的 JSON null，并保留单独核对项目全员授权的要求。仅有 null 仍无法证明实际受众。

原始负载先验签再解码。沿用站点、项目、项目键、数字工单编号及标签核对。忽略其他事件、标签不匹配和明确受限的工单。匹配项目且带标签但安全字段缺失的建单事件，在提取正文前返回简短的 `422 jira_security_missing`，使发送方能识别缺项，不保留客户内容或触发审计订阅。Atlassian 公布的重试状态不包含 422。沿用既有配置、凭据、已收原件及去重规则。无数据库变更或网络请求。

## 本机兼容性检查

升级前可在源码目录运行 `npm run --silent jira:check -- --dir DIR --project SHOP --sample FILE`。仅从不超过 8 MiB 的 `project.json` 取目标项目的 Jira 绑定，接收 1 至 32 份样本，每份不超过 Webhook 的 512 KiB 上限。复用线上分类及结构检查，不向项目写入样例。限制为有界普通文件，拒绝链接，检查读取中变更。不解析凭据值、不连接 Jira、不碰数据库。仅输出固定状态码、样本序号和计数。结构符合时退出 0，样本需核对时退出 1，参数或绑定错误时退出 2。不会验证真实签名、投递或权限。若实际环境缺少必需字段，应使用现有经授权的 CloudEvents 或人工收件流程，不得拼造或改写字段。

## 界面与验证

在集成页已配置的 Jira 行为管理员提供键盘可展开的说明，列出必需字段、拒收结果和本机命令。状态标记保持对齐，320 像素宽可换行。已有 Jira 接入编辑器同步提示要求及命令名称。页面不要求上传文件或凭据。静态说明不会在后台执行检查。先用独立原型在 1440、930、390 和 320 像素宽度的明暗主题下验证键盘、Axe 和截图。测试签名请求、缺失与 null 区别、无关事件、评论、无效或冲突的编号、项目隔离、文件上限、旧配置、敏感信息与副作用以及现有管理流程。

## 提前核对 Jira 目标

首轮编辑器截图还发现 Jira 站点字段错误沿用了允许回环地址的通用提示。离线草稿可加入回环站点、编号 0、小写项目键和带空格标签，这些配置原本就无法通过服务端核验。让本地方案准备和自检共用主机现有的四项约束，保持项目配置结构不变。提示准确的 HTTPS 站点格式，沿用聚焦错误提示，保留已填内容。窄屏下检查命令的参数和值一起换行。在原型和浏览器中逐项验证错误输入和更正后的方案。
