# Prometheus 连续验收

部署途中曾有异常，最后一个正常点可能掩盖这一事实。运维人员需要核实每条预期序列在给定时段的完整样本。时间序列指一个指标与一组唯一标签的组合。保留现有瞬时 PromQL 检查，另提供可选的连续检查，用于已记录的数值指标与可用性。

## 为何检查原始样本

[Prometheus 查询模型](https://prometheus.io/docs/prometheus/2.55/querying/basics/)允许按步长求值时在回溯期内复用前一点。填满的求值网格可能掩盖采集缺口。[HTTP API](https://prometheus.io/docs/prometheus/latest/querying/api/)、[2.53.3 路由实现](https://github.com/prometheus/prometheus/blob/v2.53.3/web/api/v1/api.go)和[查询引擎](https://github.com/prometheus/prometheus/blob/v2.53.3/promql/engine.go)支持用一次瞬时查询执行范围选择器，返回带有真实样本时间的矩阵。用矩阵证明覆盖情况，兼容旧版包含左端点和[现行左开区间](https://prometheus.io/docs/prometheus/latest/querying/basics/)。

[Argo Rollouts](https://github.com/argoproj/argo-rollouts/blob/master/metricproviders/prometheus/prometheus.go)分别检查警告和值。平台拒绝不完整响应，不保存警告正文。错误率等复杂表达式由监控团队通过[记录规则](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/)预先计算。此时检查的是记录结果本身的覆盖情况。原始抓取健康度需另行检查。

## 契约与流转

1. `prometheus` 资源在 `query` 和 `window` 中二选一，使用固定服务地址、可选主机 Bearer 引用、数字阈值以及 `gte` 或 `lte`。旧瞬时资源保留序列化格式、凭据及 GET 端点。两种模式都拒绝部分返回、警告、缺失样本和无效数字。生产环境仍需独立 HTTP 业务验收。

2. 窗口包含 `metric`、1 至 8 项名称唯一的等值 `labels`、15 至 3600 的 `seconds`、1 至 32 的 `expectedSeries` 及 3 至 300 的 `maxGapSeconds`。最大间隔不得超过窗口的三分之一。每条序列至少需要 `ceil(seconds / maxGapSeconds)` 个点，总共最多 16,384 个点。最低覆盖要求已超出预算时拒绝配置。指标名称不接受正则、自定义操作符、时间范围、函数、偏移或路径。

3. 用这些字段构造一个等值选择器。向固定 HTTPS 或回环基址的 `/api/v1/query` 提交 POST 表单，包含选择器、整秒求值时间和五秒服务端时限。端到端七秒，解压后 4 MiB。禁用重定向、缓存、请求覆盖、动态地址及此模式下的任意表达式。要求完整 HTTP 200、新鲜 Date、JSON 和匹配的唯一序列。拒绝类型混杂、空序列、过期或未来样本、标签不符、重复或乱序时间戳，以及首尾和相邻采样间隙超限。证据不足为未知。数据完整后按比较方向使用最小值或最大值，任何一点不达标均为异常。

4. 结果和冻结观察仅保存数量、时间、策略上下限及实测极值。资源视图、巡检摘要、事件、AI 上下文、时间线和交付快照都排除服务地址、指标名、查询文本、标签、凭据及响应正文。通过资源版本绑定观察。管理方案、主机配置和本地目标试算均按私有资料管理。

5. 定时结果只驱动[巡检事件](monitor.zh-CN.md)。发布关闭须绑定本次尝试的手动成功结果。完整窗口必须始于最近的成功回执、补充审批和相关事件恢复之后。等待时显示最早可用的 UTC 时间。结果从求值起经一个窗口长度过期，最长十分钟。检查失败时仍保留原有回滚路径。

## 实现前界面验证

复用基础设施编辑器及固定操作栏，默认显示现有 PromQL 输入。勾选**连续窗口验收**后显示指标、等值标签、时长、最大间隔和预期序列数，初值为 300 秒、45 秒和一条序列。字段旁说明秒数、覆盖要求和记录规则。两种模式均显示比较方式和阈值。错误获得焦点，重试保留修正，方案剔除隐藏字段。替换窗口检查时保留模式，私有信息留空。

资源行标明模式，覆盖未检查、加载、缺失、越界、过期和健康。使用已有发布阻塞提示解释观察时长不足。独立原型先验证 1440、1280、390 和 320 像素、明暗主题、键盘、Esc、失败和重试。目检截图后再开发。后续验证真实本地 HTTP、接入方案、巡检、关闭证据、浏览器下载及临时 Prometheus 服务。
