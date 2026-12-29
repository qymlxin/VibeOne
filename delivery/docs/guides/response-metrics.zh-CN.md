# 监控值班处置并避免告警循环

[English](response-metrics.md) · [运维](operations.zh-CN.md) · [事件流程](incident-review.zh-CN.md) · [设计与参考资料](../design/delivery/response-metrics.zh-CN.md)

通过项目级指标发现无人认领的事件、处置耗时较长的故障、恢复后积压的复盘和已逾期的整改。需要明细时，在已授权的「事件响应」页面定位记录。采集沿用已有 Prometheus 端点，不改变事件归属、恢复、个人通知或交付验收。可选告警须交给**独立外部值班路由**。

## 1. 开通单项目指标采集

项目已提供 `GET /api/metrics/{project}` 时，沿用现有 `metricsKey` 和抓取任务。服务端升级后会增加七组指标，升级前核对本地抓取样本数量与响应大小限制。尚未开通时，由项目管理员在「集成与插件 → 配置接入 → 通知与插件 → 指标采集」中添加，按[接入方案流程](connections.zh-CN.md)核对和启用。采集无需另开 Alertmanager 上报凭据。

在独立新项目中试用时，可在「为新项目配置」填写项目编号 `SHOP`，导入[仅指标采集方案](../../deploy/examples/monitoring/response.connections.json)。也可从已安装依赖的交付模块根目录（`delivery/`）执行离线预检。请选择新建的私有目录。初始化会生成管理员密钥，方案核对应列出一个待生成的凭据，`missing` 和 `issues` 为空。此步骤无外部连接，也不会启用方案。

```sh
D=.vibeone/response-review
F=deploy/examples/monitoring/response.connections.json
npm run -s instance:init -- --dir "$D" --project SHOP --name Lab --owner Operator
npm run -s connections -- plan --dir "$D" --from "$F"
```

实际部署时使用已批准的方案和项目。将生成的 `metricsKey` 对应凭据以私有文件挂载到 Prometheus，作为 Bearer 凭据。[独立抓取示例](../../deploy/examples/monitoring/response.prometheus.yml)中的 `/run/secrets/SHOP_METRICS` 是挂载路径，主机实际生成的文件名见启用记录。仅允许受信采集端经 HTTPS 访问。请求路径包含项目编号，抓取配置与日志均需保护。不要把令牌写进地址、规则或面板。

## 2. 读取当前工作量

接口返回 Prometheus 0.0.4 文本。下列每组指标固定输出三个 `severity` 值，依次为 `critical`、`warning`、`info`。第一组为已有指标，其余共新增 21 条时间序列。不返回事件编号、名称、负责人、原始时间戳及记录正文。成功抓取时空队列显示零值。缺少数据意味着工作量未知。

| 瞬时指标 | 当前值 |
|---|---|
| `vibeone_unresolved_incidents` | 待认领与处置中事件总数。 |
| `vibeone_unacknowledged_incidents` | 仍处于待认领状态的事件数。 |
| `vibeone_oldest_unacknowledged_incident_age_seconds` | 待认领事件中，自登记至今最长的等待秒数。 |
| `vibeone_oldest_unresolved_incident_age_seconds` | 待认领或处置中的事件，自登记至今最长的未解决秒数。 |
| `vibeone_handed_over_incidents` | 处置中且已指定交接负责人的事件数。多次交接只计一次。 |
| `vibeone_incidents_awaiting_review` | 已解决但尚未发布复盘的事件数，包括旧记录。 |
| `vibeone_open_corrective_actions` | 复盘后仍未结项的整改事项数。仅提交进度时保持未结。 |
| `vibeone_overdue_corrective_actions` | 当前截止日早于 UTC 今日的未结整改事项数。 |

时长从 VibeOne 首次登记时开始，按整秒计算。重复告警或换班不会重新计时。首秒内和时钟回拨时可能为零，需同时查看数量。解决后立即从活动总数中移除。未认领和已交接事件都是未解决总数的子集，不要重复相加。

按协调世界时（UTC）计算，截止日为 2027 年 2 月 28 日的整改事项在 `2027-02-28T23:59:59Z` 仍未逾期，从 `2027-03-01T00:00:00Z` 起逾期。同一事件中另一条截止日为 3 月 1 日的未结事项仍未逾期。提交进度后继续计数，验证通过或明确终止才结项。重新打开及调整分工后以当前截止日为准。

例如，可分别查询最久未认领的严重事件等待秒数及全部已逾期整改项。请用实际的单项目抓取任务名替换 `vibeone-response`。

```promql
vibeone_oldest_unacknowledged_incident_age_seconds{job="vibeone-response",severity="critical"}
```

```promql
sum(vibeone_overdue_corrective_actions{job="vibeone-response"})
```

## 3. 启用规则前先隔离值班路由

**禁止将这些告警送入 VibeOne 事件回调、收件机器人或任何会绕回这些入口的转发链。** 若将积压告警写回被监控队列，可能额外生成事件并继续积压复盘。

1. 使用独立于工作台的值班接收器。将[路由示例](../../deploy/examples/monitoring/response.alertmanager.yml)中的保留地址换成实际目标，单独挂载 `EXTERNAL_ONCALL` 凭据。目标须支持 Alertmanager 回调格式及恢复通知。保留现有根接收器和升级规则，示例根接收器会丢弃未匹配通知。

2. 将匹配 `vibeone_route="external-response"` 的子路由放在首位，保留 `continue: false`。给**每条**已有 VibeOne 回调路由的匹配条件加上 `vibeone_route!="external-response"`。检查合并后的实际路由树，包括父级条件。若匹配其他接收器或外部标记被移除，先停止启用。

3. 在基础设施附加元数据之前，告警标签只含告警名、通知级别和路由标记。检查 Prometheus 外部标签、标签改写、生成的链接、Alertmanager 外部地址与下游追加信息。使用中性别名和已批准的私有目标，消息中不得带客户及项目标识。多个项目应分别隔离路由和告警身份，避免不同项目的队列合并成同一条通知。

## 4. 自行确定并测试阈值

[规则](../../deploy/examples/monitoring/response.rules.yml)独立于现有监控示例，运维主动加载后才会生效。以下数值仅供演示。团队自行确定覆盖范围、阈值、持续时间与升级策略。达到阈值后才开始计算 `for`，实际收到通知还受抓取、求值与投递间隔影响。

| 告警 | 示例条件 | `for` |
|---|---|---|
| `VibeOneUnclaimedCriticalIncident` | 严重事件最长未认领时间 ≥ 300 秒 | 2m |
| `VibeOneUnresolvedCriticalIncident` | 严重事件最长未解决时间 ≥ 3,600 秒 | 5m |
| `VibeOneReviewsPending` | 全级别待复盘事件合计至少 5 个 | 30m |
| `VibeOneCorrectiveActionsOverdue` | 全级别至少有 1 项逾期整改 | 15m |
| `VibeOneResponseMetricsUnavailable` | 项目采集缺失或不可用 | 2m |

每个项目只使用一个抓取任务和一个目标。所有规则的 `job` 要与实际抓取任务相同，保留接口原有 `severity`。将记录规则放在本组首位。仅在目标唯一、`up` 成功且采集时间距今不超过 90 秒、该目标全部 21 种指标和严重度组合各出现一次时，才输出 `job_instance:vibeone_response_metrics:ready`。若修改示例中的 30 秒间隔，需同步调整时效窗口。数据不可用时，工作量告警也可能消退。确认故障恢复前始终核对指标端点和实际事件。

从交付模块根目录（`delivery/`）验证示例和[规则用例](../../deploy/examples/monitoring/response.test.yml)。调整门槛时应配套更新测试副本。合并到实际配置后再次测试路由，即使额外携带项目标签，也必须只命中 `external-oncall`。

```sh
cd deploy/examples/monitoring
promtool check rules response.rules.yml
promtool test rules response.test.yml
amtool check-config response.alertmanager.yml
amtool config routes test --config.file=response.alertmanager.yml --verify.receivers=external-oncall vibeone_route=external-response vibeone_project=SHOP
```

在监控主机上使用 `promtool check config` 加实际文件路径检查合并后的 Prometheus 配置。加载规则前，在测试环境确认鉴权抓取与外部接收器可用。回退时先移除可选规则，保留外部路由直至通知对账完成。停止专用抓取后再[回退接入变更](connections.zh-CN.md)。复用项目凭据时须保护原有采集方。

## 5. 复验隔离演练

在隔离 Linux 主机安装服务端依赖及标准软件包模板，可信 `PATH` 中需有 `prometheus`、`promtool`、`alertmanager` 和 `amtool`。若发行版将程序命名为 `prometheus-alertmanager`，可在演练专用的 `PATH` 目录添加指向该程序的 `alertmanager` 链接。从交付模块根目录（`delivery/`）执行。

```sh
node --experimental-strip-types scripts/response-metrics-lab.ts
```

[演练脚本](../../scripts/response-metrics-lab.ts)使用临时凭据、可控工作台时钟与回环 HTTP 服务。先核验原始规则，再在临时副本中缩短轮询和通知等待。Debian 13 arm64 上的 Prometheus 与 promtool 2.53.3+ds1-2、Alertmanager 与 amtool 0.28.1+ds-1 已通过 24 项规则断言及 5 组实测。外部鉴权测试端收齐 5 对触发与恢复，工作台只保留预期的 5 个已解决事件。实际部署时仍需复验鉴权、传输安全与值班升级链路。
