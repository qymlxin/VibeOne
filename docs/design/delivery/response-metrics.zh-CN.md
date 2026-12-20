# 事件处置与整改的项目级指标

[English](response-metrics.md) · [服务指标](telemetry.zh-CN.md) · [事件处置](incident-review.zh-CN.md) · [巡检](monitor.zh-CN.md)

## 值班团队要回答的问题

值班人员要区分无人认领的事件和已有负责人但尚未恢复的长期故障。确认恢复后，两项计时都结束。运维仍可能需要复盘或验证逾期整改。继续使用已有事件页面及权限检查查看详情。本次仅扩展指标和可选监控示例，没有新增页面、浏览器状态或视觉变更，无需制作界面原型。

## 接口约定

沿用 `GET /api/metrics/{project}`、现有 `metricsKey` Bearer 凭据与 Prometheus 0.0.4 文本格式。保留 `vibeone_unresolved_incidents`，新增七组瞬时值。每组只用 `severity`，依次固定为 `critical`、`warning`、`info`。空分组也返回零，每次项目抓取固定新增 21 条时间序列。存储的文本不作为标签，排除客户、项目、资源、人员、事件编号、记录正文、原始日期和时间戳及地址。授权失败或数据不可用不能解释为零待办。

| 瞬时指标 | 当前值 |
|---|---|
| `vibeone_unacknowledged_incidents` | 仍处于待认领状态的事件数。 |
| `vibeone_oldest_unacknowledged_incident_age_seconds` | 待认领事件中，自登记至今最长的等待秒数。 |
| `vibeone_oldest_unresolved_incident_age_seconds` | 待认领或处置中的事件，自登记至今最长的未解决秒数。 |
| `vibeone_handed_over_incidents` | 处置中且已指定交接负责人的事件数。多次交接只计一次。 |
| `vibeone_incidents_awaiting_review` | 已解决但尚未发布复盘的事件数，包括旧记录。 |
| `vibeone_open_corrective_actions` | 复盘后仍未结项的整改事项数。仅提交进度时保持未结。 |
| `vibeone_overdue_corrective_actions` | 当前截止日早于 UTC 今日的未结整改事项数。 |

遵循 [Prometheus 命名及标签数量建议](https://prometheus.io/docs/practices/naming/)。[Prometheus 埋点指南](https://prometheus.io/docs/practices/instrumentation/)及 [kube-state-metrics](https://github.com/kubernetes/kube-state-metrics/blob/main/internal/store/pod.go)倾向导出原始时间戳再计算时长。为避免直接暴露事件登记时间，并与事件分析口径一致，本功能每次抓取用同一个工作台时钟计算整秒。时钟回拨时最短为零。起点是工作台登记时间。日志、关联、认领和交接都不会重置。首秒内也可能显示零秒，需结合数量判断。

使用按项目限定的 [SQLite 部分索引](https://sqlite.org/partialindex.html)，只覆盖未解决、待复盘和仍有未结整改的事件。沿用启动时的索引创建流程。数据库版本与原事件结构保持不变。单条语句从当前事件摘要一致聚合，仅在可能逾期时通过 [json_each](https://www.sqlite.org/json1.html) 展开同项目同事件的有限整改清单，不能按最早期限把整组判作逾期。按协调世界时（UTC）计算，截止日次日零点起才逾期。验证通过或明确终止后移出，重新打开和调整分工后按当前状态与期限计数。无需重放审计、逐人查询、读写通知、探测、SDK 调用或新增调度。

## 可选告警和隔离路由

为单个项目抓取任务和单一目标提供独立示例，不加入现有 `rule_files` 与投递路由。用 [PromQL 聚合](https://prometheus.io/docs/prometheus/latest/querying/operators/)移除 `job`、`instance`、项目标签等来源维度。抓取缺失、重复、失败或指标不全时独立提示核查遥测，并暂停业务队列告警。未认领、未解决、待复盘和逾期整改分别提供可调整的门槛与[持续时间](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/)。安装方自行确认实际覆盖范围和阈值。平台不预设客户服务级别协议。

为告警标记专属外部值班目标。遵循 [Alertmanager 路由树](https://prometheus.io/docs/alerting/latest/configuration/)与[路由遍历源码](https://github.com/prometheus/alertmanager/blob/v0.28.1/dispatch/route.go)。首条命中路由须停止继续匹配。每条 VibeOne 回调都要明确排除此类告警。隔离演练若发现意外路由或新增事件即失败。模板与告警不得携带凭据和客户标识。启用前还需检查 Prometheus 与下游路由追加的标签。

## 验证计划

验证空实例、权限隔离、不同项目同编号、大量事件、旧数据库、多次交接、恢复后无需整改、混合期限、UTC 跨日、转交、提交进展、验证、终止和重开时的指标。检查查询计划及无副作用。参考 [promtool 规则测试](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/)与[上游用例](https://github.com/prometheus/prometheus/blob/v2.53.3/cmd/promtool/testdata/unittest.yml)，覆盖阈值边界、持续时间、恢复、缺失序列和额外标签。临时 Linux 仅使用回环 HTTP、临时凭据和隔离目录，实测真实 Prometheus 与 Alertmanager 的触发和恢复。

## 实现验证

部分索引只包含未结工作。SQLite 第二次筛选使用项目、严重度、状态和最早截止日，再按项目、种类及编号读取符合条件的整改清单。`d179f47` 旧版数据层创建数据库，在本次升级后重新打开并写入解决状态。新版再次读取时版本号未变，完整性检查通过。

类型检查与 57 项定向测试通过。本机内存库每种情形各采样 130 次，1,000 个活动事件的查询中位耗时为 0.262 毫秒，另加 30,000 个已结清事件后为 0.263 毫秒。该数据仅为开发实测，实际开销还取决于活动工作量以及需核实逾期的清单数量和大小。

[值班指南](../../guides/response-metrics.zh-CN.md)提供仅启用指标采集的方案、规则测试与隔离演练。Debian 13 arm64 上的 Prometheus 与 promtool 2.53.3+ds1-2、Alertmanager 与 amtool 0.28.1+ds-1 已通过 24 项规则断言和全部 5 组实测。五对外部触发与恢复鉴权及关联通过，未产生额外事件。未改动客户端点或通知策略。
