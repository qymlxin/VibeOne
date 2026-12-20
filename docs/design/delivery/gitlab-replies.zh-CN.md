# 在收件前核实 GitLab 工单回复

为已接入 GitLab 签名工单事件的团队扩展[业务回复](source-replies.zh-CN.md)。管理员按项目开通，事先确认 VibeOne 项目所有成员均有权阅读来源评论。产品人员可核对收件、另写结论或新建跟进需求。不增加对外发言权限、执行器访问、自动处置、数据库迁移或编码通道。

## 协议依据与适用范围

- [GitLab 签名令牌](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens)验证原始事件。[工单评论示例](https://docs.gitlab.com/user/project/integrations/webhook_events/#comment-on-an-issue)与开源[事件](https://gitlab.com/gitlab-org/gitlab/-/raw/master/lib/gitlab/data_builder/note.rb)、[评论](https://gitlab.com/gitlab-org/gitlab/-/raw/master/lib/gitlab/hook_data/note_builder.rb)、[工单](https://gitlab.com/gitlab-org/gitlab/-/raw/master/lib/gitlab/hook_data/issue_builder.rb)构造器区分新增评论、内部备注、系统事件和保密工单。部分示例缺少可见性字段。证明缺失一律不收。单靠事件中的用户信息也无法确定作者是人工账号。

- GitLab [GraphQL](https://docs.gitlab.com/api/graphql/) 能指定最少所需字段。[根查询](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/query_type.rb)含实验性 `note(id: NoteID!)`，以及 `issue(id: IssueID!)` 和 `currentUser`。部署版本须完整支持所选[评论](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/notes/note_type.rb)、[基础字段](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/notes/base_note_interface.rb)、[工单](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/issue_type.rb)和[用户](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/user_interface.rb)字段。响应残缺或报错时无替代协议。[评论模型](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/models/note.rb)可能将更新时间作为编辑时间。未编辑记录的[编辑人](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/models/concerns/editable.rb)为空。因此同时校验时间相同及编辑人显式为 null。

- 保留 Jira Cloud 工单收件和人工回告。单靠签名 [Webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/) 无法证明读者范围。[子评论](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/)继承父级限制，[服务请求评论](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/)也可能只对该请求的客户可见。两者都不能证明整个项目有权限，因此不开通 Jira 评论。

## 收件边界

1. 要求独立的 [32 字节项目签名密钥](https://docs.gitlab.com/api/project_webhooks/)、单独的 `read_api` 令牌与读取账号数字 ID、显式确认读者范围、1 至 100 个不同的人工账号数字 ID。排除读取和回告账号。开启回告时须填写与读取账号不同的回告账号 ID。默认关闭，旧方案未启用时规范化内容不变。审批预览显示准确的 GraphQL 地址、范围数量和摘要。浏览器不接触凭据。

2. 只为启用后新建且具有不可变工单 ID、项目 ID 的签名工单建立绑定。工单与每条评论的创建时间均须与各自签名时间、本地接收时间相差不超过五分钟。限顶层文字评论，忽略讨论串、附件和代码差异备注。忽略历史导入、旧原件、缺少原件和已忽略的线索。核对原始签名及时间戳、`Note Hook`、精确 HTTPS 项目、`note` 事件、`Issue` 目标、新增动作、作者、签名中的项目与工单 ID、项目内工单编号以及新鲜且未编辑的评论。须显式提供 `internal=false`、`system=false`、`confidential=false`。在外部查询前排除不支持的目标、回告回音和未授权作者。

3. 仅向已配置的同源地址发出一次固定 `POST /api/graphql`，变量只有工单和评论全局 ID。禁止使用事件内的地址、重定向、列表查询、写操作、正文拉取、原始日志、自动重试或返回上游错误详情。每项目最多四个并发查询，连续一分钟内最多六十次尝试。每台服务同时最多核对十六条。每个项目最多八条并发重投等待首次事务完成，不对不同载荷复用核实结果。每次限制为 32 KiB 和四秒。复核项目 ID 及路径、工单 ID、编号及可见性、评论 ID 和所属工单、编辑状态、导入和系统标记、读取账号及活跃人工作者 ID。拒收不留正文。暂时无法验证只返回可重试的通用错误。

4. 在本地事务内再次检查原件绑定。按 VibeOne 项目、GitLab 站点、项目 ID 与评论 ID 去重。签名正文限 12,000 个字符。根据原件重建规范链接。产品人工处置遵循既有规则，遵守需求撤回限制。评论原文不进入提示词、提醒、插件或回告。验证时点为收件时。来源后续改权不会擦除本地证据。读者范围变化、保留和删除需单独核对。

## 交互原型与交付检查

沿用 GitLab 接入编辑器，在人工回告下方单设默认关闭的回复复选框。打开后说明固定只读查询，展开读取账号 ID、作者清单、服务账号 ID 与必选读者确认项。仅在收取和回告同时启用时显示必填服务账号。修改其他字段后清除读者确认。说明 HTTPS 要求及主机生成的签名密钥与另行提供的令牌。密钥留在主机。复用紧凑标签、焦点轮廓、行内校验和可换行说明。既有业务回复对话框显示 GitLab、项目与工单编号、作者、时间及原评论链接。结论初始留空，键盘可返回列表。

接线前在本地独立原型验证亮暗主题和 1440、930、390、320 像素宽度。覆盖键盘、空态、加载、失败、重试、长文本和校验，目检截图并做无障碍检查。再用合成数据测试签名回调、受限状态、版本不适配、重放、竞态、撤权、跨项目隔离、凭据轮换与人工处置。租户须在启用前自行验收事件字段、查询支持、访问策略、TLS 和凭据生命周期。
