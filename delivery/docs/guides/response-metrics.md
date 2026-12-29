# Monitor incident response without creating alert loops

[简体中文](response-metrics.zh-CN.md) · [Operations](operations.md) · [Incident workflow](incident-review.md) · [Design and sources](../design/delivery/response-metrics.md)

Use these project gauges to spot unclaimed incidents, long-running investigations, backlogs after recovery and late corrective work. Open the authorized **事件响应** page to identify the affected records. Collection uses the existing Prometheus endpoint and does not change incident ownership, recovery, personal notifications or delivery checks. The optional alerts belong on an **independent external on-call route**.

## 1. Enable a single project scrape

If the project already exposes `GET /api/metrics/{project}`, keep its current `metricsKey` and scrape job. The seven new families appear after the server upgrade. Check any local scrape sample or body-size limits before upgrading. If collection is disabled, a project administrator can add **集成与插件 → 配置接入 → 通知与插件 → 指标采集**. Follow the [connection review and activation procedure](connections.md). The separate Alertmanager intake credential is unnecessary for collection.

To review an isolated new project, import [the metrics-only plan](../../deploy/examples/monitoring/response.connections.json) under **为新项目配置** with code `SHOP`, or run this offline preview from the delivery module root (`delivery/`) with dependencies installed. Choose a new private directory. Initialization creates an owner key. The review should show one generated credential and empty `missing` and `issues`. No external connection or activation is made.

```sh
D=.vibeone/response-review
F=deploy/examples/monitoring/response.connections.json
npm run -s instance:init -- --dir "$D" --project SHOP --name Lab --owner Operator
npm run -s connections -- plan --dir "$D" --from "$F"
```

For a real deployment, use the approved plan and project. Mount the value of the generated `metricsKey` as a private Prometheus bearer file. The [optional scrape example](../../deploy/examples/monitoring/response.prometheus.yml) uses `/run/secrets/SHOP_METRICS` as a mount path. The generated host filename is in the activation record. Restrict the endpoint to trusted collectors over HTTPS. Protect scrape configuration and logs because the request path contains the project code. Never include tokens in URLs, rules or dashboards.

## 2. Read the current workload

The endpoint returns Prometheus text format 0.0.4. Every family below emits three `severity` values, always `critical`, `warning` and `info`. The first family already existed. The others add 21 time series. No case IDs, names, owners, raw timestamps or notes appear. A successful scrape includes zeroes for empty queues. Missing data means the workload is unknown.

| Gauge | Current value |
|---|---|
| `vibeone_unresolved_incidents` | Open and acknowledged incidents combined. |
| `vibeone_unacknowledged_incidents` | Incidents still open and awaiting their first acknowledgment. |
| `vibeone_oldest_unacknowledged_incident_age_seconds` | Longest current wait since registration among open incidents. |
| `vibeone_oldest_unresolved_incident_age_seconds` | Longest age since registration across open and acknowledged incidents. |
| `vibeone_handed_over_incidents` | Acknowledged incidents with a current handover coordinator. A second transfer still counts once. |
| `vibeone_incidents_awaiting_review` | Resolved incidents with no published review, including older records. |
| `vibeone_open_corrective_actions` | Pending actions across reviewed incidents. Evidence alone leaves work open. |
| `vibeone_overdue_corrective_actions` | Open actions whose current due date precedes today in UTC. |

Ages use whole seconds from first registration in VibeOne. A duplicate alert or a shift change never restarts a clock. The first second and a clock rollback can yield zero, so check counts too. Resolution removes the incident from the active totals immediately. Unacknowledged and handed-over counts are subsets of unresolved work. Never add them to that total.

An action due on February 28 in 2027 is still on time at `2027-02-28T23:59:59Z` and overdue at `2027-03-01T00:00:00Z`, using Coordinated Universal Time (UTC). A second open action on the same case due March 1 remains on time. Progress keeps work open. Verification or waiver closes it. Reopening and reassignment use the current due date.

For example, query the oldest critical wait and total overdue actions separately. Use the actual single-project scrape job in place of `vibeone-response`.

```promql
vibeone_oldest_unacknowledged_incident_age_seconds{job="vibeone-response",severity="critical"}
```

```promql
sum(vibeone_overdue_corrective_actions{job="vibeone-response"})
```

## 3. Isolate the on-call route before loading any rules

**Never send these alerts to VibeOne incident hooks, intake bots or any forwarding chain that returns to them.** Feeding a backlog alert into the monitored queue can create another incident and another overdue review.

1. Use a receiver operated independently of the workspace. In [the routing example](../../deploy/examples/monitoring/response.alertmanager.yml), replace the reserved URL and mount a dedicated `EXTERNAL_ONCALL` credential. The destination must accept Alertmanager webhook payloads and resolved notifications. Keep your current root receiver and escalation rules. The sample root discards unmatched notifications.

2. Place the `vibeone_route="external-response"` child first, with `continue: false`. Add `vibeone_route!="external-response"` to the matchers of **every** existing VibeOne webhook. Verify the final merged tree, including parent matchers. Stop if another receiver matches or the external marker is stripped.

3. Output alerts carry only their alert name, paging severity and routing marker before any infrastructure adds metadata. Check Prometheus external labels, relabeling, generated links, Alertmanager external URLs and any downstream enrichment. Use neutral aliases and approved private destinations. Keep customer and project identifiers out of messages. For separate projects, isolate routes and alert identities so that different queues cannot collapse into one notification.

## 4. Choose and test local thresholds

The [rules](../../deploy/examples/monitoring/response.rules.yml) are separate from the existing monitoring example and disabled until an operator adds them. Each value below is a test example. The team sets its own coverage, threshold, sustained duration and escalation policy. The duration in `for` starts only after the threshold is reached. Scrape, evaluation and notification intervals add further latency.

| Alert | Example condition | `for` |
|---|---|---|
| `VibeOneUnclaimedCriticalIncident` | Oldest unacknowledged critical incident ≥ 300 s | 2m |
| `VibeOneUnresolvedCriticalIncident` | Oldest unresolved critical incident ≥ 3,600 s | 5m |
| `VibeOneReviewsPending` | At least five incidents awaiting review across all levels | 30m |
| `VibeOneCorrectiveActionsOverdue` | At least one open overdue action across all levels | 15m |
| `VibeOneResponseMetricsUnavailable` | Missing or unreliable project scrape | 2m |

Use one job with one target per project. Match `job` in every rule to the actual scrape job and leave the exported `severity` intact. Keep the recording rule first in this group. It emits `job_instance:vibeone_response_metrics:ready` only for one successful target with an `up` sample no more than 90 seconds old and all 21 required metric and severity combinations present exactly once on that target. Adjust the freshness window if the example's 30-second intervals change. While data is unavailable, workload alerts can clear. Always verify the endpoint and the actual incident before treating a notification as recovery.

From the delivery module root (`delivery/`), validate the examples and [rule tests](../../deploy/examples/monitoring/response.test.yml). Use tested copies of the files when changing limits. Repeat the route test with the deployed configuration and require `external-oncall` alone, even when a project label is present.

```sh
cd deploy/examples/monitoring
promtool check rules response.rules.yml
promtool test rules response.test.yml
amtool check-config response.alertmanager.yml
amtool config routes test --config.file=response.alertmanager.yml --verify.receivers=external-oncall vibeone_route=external-response vibeone_project=SHOP
```

On the monitoring host, validate the merged Prometheus config with `promtool check config` and the actual file path. Confirm the protected scrape succeeds and check the external receiver in a test environment before loading the rules. For rollback, remove the optional rules first. Keep the external route through notification reconciliation. Stop any dedicated scrape before [reversing the connection change](connections.md). Preserve existing consumers when reusing a project credential.

## 5. Repeat the isolated exercise

Use an isolated Linux host with server dependencies installed, normal package templates and `prometheus`, `promtool`, `alertmanager` and `amtool` on a trusted `PATH`. If the distribution calls the binary `prometheus-alertmanager`, place a private `alertmanager` symlink to it on the lab `PATH`. Run from the delivery module root (`delivery/`).

```sh
node --experimental-strip-types scripts/response-metrics-lab.ts
```

The [exercise](../../scripts/response-metrics-lab.ts) uses temporary credentials, a controlled workspace clock and loopback HTTP services. It first checks the unchanged rules, then shortens polling and notification waits in temporary copies. On Debian 13 arm64 with Prometheus and promtool 2.53.3+ds1-2 and Alertmanager and amtool 0.28.1+ds-1, all 24 rule expectations and five live checks passed. Five firing and recovery pairs reached the authenticated external test receiver. The workspace retained just the five intended resolved incidents. Repeat authentication, transport security and escalation checks at your own deployment boundary.
