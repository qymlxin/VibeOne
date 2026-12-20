# 生产发布须有可核实的业务响应

## 判定依据与边界

现有 HTTP 读取器按成功状态码判断连通性。本地复现中，HTTP 206 和正文报告 `DOWN` 的 HTTP 200 均通过，仅有主机或数据库检查也满足原独立检查规则。旧配置继续可读。生产发布必须明确提供应用证据，覆盖通用 Webhook、受管运行时和 Kubernetes 镜像发布。

对照 [Prometheus blackbox_exporter](https://github.com/prometheus/blackbox_exporter/blob/master/CONFIGURATION.md) 的状态和响应体检查、[Gatus](https://github.com/TwiN/gatus) 的字段条件及 [Spring Boot Actuator 健康端点](https://docs.spring.io/spring-boot/api/rest/actuator/health.html)。依据 [HTTP 200](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.1) 要求完整响应，采用 [RFC 6901](https://www.rfc-editor.org/rfc/rfc6901.html) 的受限 JSON Pointer 子集，按 [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259.html#section-4) 建议要求同一对象的成员名唯一。

## 输入与结果

- 为 `http` 增加可选 `acceptance`。未设置规则时保留连通性检查。`json` 验证受限字段路径及严格类型的字符串、布尔值或整数，`text` 核对简短公开状态值，允许纯文本末尾带一次换行。禁止脚本、正则表达式、额外请求头、查询参数、方法覆盖和重定向。

- 仅向固定 HTTPS 地址发起一次 GET，本机回环部署可用 HTTP。地址和令牌均在主机配置。检查目标不能与 Webhook 或运行时控制路径重合，同时识别常见地址别名。请求禁用缓存，时限 7 秒，UTF-8 响应上限 64 KiB，验证协议状态、响应时间、缓存时间和媒体类型。HTTP 失败或预期值不符判为异常，字段缺失、重复键、JSON 格式错误或响应陈旧判为未知。

- 成功时仅保存汇总证据，并绑定资源配置摘要与准确发布尝试。工作台视图、审计记录、巡检历史和交付快照中不保留响应体、字段路径、预期值、令牌、地址或响应头。接入方案和主机配置应私密保管。

## 升级与发布策略

读取旧实例时不修改资源指纹，不自动升级。新增或变更生产环境必须包含独立的 HTTP 业务响应规则。旧项目的无关变更可继续操作。管理员可按原编号替换现有 HTTP 资源。保留非生产演练，受管运行时至少需要独立 HTTP 检查。资源目录与交付自检在首次下发前提示升级。

发布计划、审批、下发、待发队列、晋级和确认交付时均验证规则。新发布开始前核对完整晋级路径。旧证据继续可读。原目标仍可接收鉴权回执及经独立审批的回滚。业务规则缺失时不发送队列中的待发部署。已可能发出的请求保留不确定状态，禁止虚构流水线回执。先核实在途发布，再切换配置。

## 页面与验证

保留「基础设施」下的 HTTP 编辑器。在鉴权后增加响应验证选择器。JSON 仅展示字段路径、类型与预期值，纯文本仅展示一个简短值输入。说明仅填写公开状态值。在接收器向导的生产环境开关下复用相同控件。管理员核对时在目标旁展示所选验证规则。隐藏令牌内容，保留返回、重试、取消与键盘操作。

资源目录区分连通性与业务检查。生产检查缺失时使用既有警告样式，禁用不安全的提交、批准和部署，允许退回和回滚。生产自检可跳转到 HTTP 配置。实现前先独立验证明暗主题、桌面与 320 像素的原型控件及键盘阻断。测试真实本机 HTTP 响应、格式错误与过期数据、权限、定时恢复、发布门槛、升级、证据脱敏和接入方案启用。

## 升级前已上线并处于观察期的计划

参考 [GitHub 环境保护](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments) 和 [GitLab 发布审批](https://docs.gitlab.com/ci/environments/deployment_approvals/) 的独立审批，以及 [Argo Rollouts](https://github.com/argoproj/argo-rollouts) 的[切流后验证](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/#bluegreen-post-promotion-analysis)。观察异常仍需沿用 VibeOne 的独立审批回滚。

新生产计划在创建时标记 HTTP 验收策略。仅限此前已上线并处于观察期的生产计划，须具备经鉴权的成功部署回执、原目标及路径指纹，且原计划缺少业务规则、尚未补充。管理员在同一环境新增独立资源，使用新编号。原环境、必检清单、目标指纹和回滚绑定均不变。

评审员须同时独立于原发布申请人和下发人。对照主机私有核对结果中的资源指纹，记录审批理由并一次批准。绑定当前需求版次、部署尝试及资源指纹。批准后和故障恢复后，原检查项与补充 HTTP 规则都须重新手动检查。观察期间保护补充资源，资源异常时仍可独立审批回滚。

交付页提供空状态、人员限制、只读目标标识及确认前的完整指纹。交付归档记录审批人、审批时间、理由摘要、资源版次、部署尝试和实测证据。交付完成后，管理员仍须更新环境的长期检查清单。补充审批仅适用于本次计划。
