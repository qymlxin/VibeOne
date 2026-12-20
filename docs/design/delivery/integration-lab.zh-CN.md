# 离线企业接入演练

## 先校验契约再连接系统

沿用 [CloudEvents HTTP 绑定](https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/http-protocol-binding.md)、[CDEvents 构建约定](builds.zh-CN.md)、[GitHub 签名](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)和 [Alertmanager Webhook v4](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)。在保留的插件 SDK 里提供工单和构建封装、部署请求验证和关联回执辅助函数。不能启动子进程、使用模型、访问来自消息的 URL 或自行认定部署成功。接收方先验证项目、环境、来源、类型、时间戳、动作、尝试编号、主题和原始字节。调用方负责事件身份去重和真实部署结论。

## 可执行的验收演练

在临时回环端口启动空白实例与本地接收服务，使用内存中的一次性凭据。走实际 HTTP 接口并覆盖失败情况。合并 GitHub、[GitLab](gitlab.zh-CN.md)、[Jira Cloud](jira.zh-CN.md) 与 CloudEvents 四种工单来源，分配人工角色，校验任务和 CI，拒绝跳过预发，按[发布路径](promotion.zh-CN.md)将同一构建从预发推进到模拟生产，验证生产级职责分离，下发签名请求，接收鉴权回执，检查健康状况，演练事件恢复，确认交付并验证脱敏签名订阅。关闭所有监听，仅清理临时目录。禁止读取用户配置、连接真实供应商或调用部署工具。明确标注流水线及业务服务为模拟。

## 交付企业的材料

提供仅含密钥引用与示例域名的静态参考配置。由运行时校验器导出机器可读的请求和配置结构，说明 JSON Schema 无法表示的额外检查。在持续集成中验证启动、协议示例、结构输出和全程隔离演练。

## 可移交的接口定义

使用 [Zod 输入结构](https://zod.dev/json-schema)生成 JSON Schema 2020-12，嵌入 [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)。包含用户 Bearer 请求、合作方回调、指标和健康检查，不开放内部浏览器会话和执行器租约。精确定义请求字段和响应概要。配置结构中不提供密钥默认值。只在新目录导出，无需读取项目、监听端口或访问网络。验证操作唯一性、每条路由的凭据、参数覆盖、本地引用及示例数据。运行时权限、地址校验、内容规范化、跨字段检查、幂等与流程门禁仍然生效。

### 补齐成员端的前置依赖与迭代分工分页协议

两个已有接口均以必填查询参数 `view` 选择返回结构。按 [OpenAPI 3.1 参数对象](https://spec.openapis.org/oas/v3.1.1.html#parameter-object)与 [Zod 结构导出](https://zod.dev/json-schema)，从服务端分支直接汇总参数可选值。分开的 OpenAPI 参数无法完整表达跨字段约束，因此逐分支说明组合限制，服务端仍拒绝无效组合。保持地址和权限不变。

覆盖两组完整响应，包含历史分工、未拆解需求、已撤回的相邻需求和解除依据。以临时实例实发 HTTP 响应核对，检查参数边界、操作编号并用独立 OpenAPI 校验器复验。前置候选和历史页为空时结构相同，联合类型须允许同时满足两个分支。

成员令牌协议同时补齐当前项目管理员的名录查询和操作。标明管理员、本地邀请开关、版本约束与邀请码只显示一次。导出不携带实际值，不增加凭据处理行为。浏览器兑换邀请、会话 Cookie、身份重定向和私有执行器租约仍不纳入此协议。
