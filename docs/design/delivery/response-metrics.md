# Project metrics for incident response and corrective work

[简体中文](response-metrics.zh-CN.md) · [Service metrics](telemetry.md) · [Incident response](incident-review.md) · [Monitoring](monitor.md)

## What the team needs to know

An on-call engineer needs to distinguish an incident waiting for a first response from a long investigation that already has an owner. Recovery ends both clocks. An operator can still owe a review or need to verify overdue corrective work. Keep the incident panel and its permission checks as the place to inspect details. This change is confined to metrics and optional monitoring examples. It has no new screen, browser state or visual change to prototype.

## Contract

Reuse `GET /api/metrics/{project}` with the existing `metricsKey` bearer credential and Prometheus 0.0.4 text format. Keep `vibeone_unresolved_incidents` and add seven gauge families. Each uses only `severity`, with `critical`, `warning` and `info` in that order. Emit a zero for each empty bucket, adding exactly 21 series per project scrape. Never use stored text as a label. Exclude tenant, project, resource, member and incident identifiers, notes, deadlines, timestamps and URLs. Failed authorization or unavailable data cannot stand in for zero work.

| Gauge | Current value |
|---|---|
| `vibeone_unacknowledged_incidents` | Incidents still open and awaiting their first acknowledgment. |
| `vibeone_oldest_unacknowledged_incident_age_seconds` | Longest current wait since registration among open incidents. |
| `vibeone_oldest_unresolved_incident_age_seconds` | Longest age since registration across open and acknowledged incidents. |
| `vibeone_handed_over_incidents` | Acknowledged incidents with a current handover coordinator. A second transfer still counts once. |
| `vibeone_incidents_awaiting_review` | Resolved incidents with no published review, including older records. |
| `vibeone_open_corrective_actions` | Pending actions across reviewed incidents. Evidence alone leaves work open. |
| `vibeone_overdue_corrective_actions` | Open actions whose current due date precedes today in UTC. |

Follow [Prometheus naming and cardinality guidance](https://prometheus.io/docs/practices/naming/). [Prometheus instrumentation guidance](https://prometheus.io/docs/practices/instrumentation/) and [kube-state-metrics](https://github.com/kubernetes/kube-state-metrics/blob/main/internal/store/pod.go) favor source timestamps for age calculations. Here we supply elapsed whole seconds on each scrape from one workspace clock to keep raw registration times out of the response and align with incident analysis. Clamp clock rollback to zero. The age reflects registration in the workspace. Logs, links, acknowledgment and handovers never reset registration. A zero age also occurs within the first second, so retain the counts.

Use a project-scoped [SQLite partial index](https://sqlite.org/partialindex.html) on unresolved incidents, missing reviews and outstanding actions. Create it once with existing startup indexes. Leave the database version and stored incident schema untouched. Aggregate one consistent statement, reusing the current incident summary. Only for a potentially overdue incident, expand its current bounded action list with [json_each](https://www.sqlite.org/json1.html) under the same project and incident. Never multiply a count by the earliest deadline. Under Coordinated Universal Time (UTC), a date becomes overdue at midnight on the following day. Verification and waiver remove an action. Reopening and reassignment use the current date and status. Avoid event replay, per-user queries, notification reads or writes, probes, SDK calls and new scheduling.

## Optional alerts and safe routing

Ship isolated examples for one project job and one target. Keep them out of existing `rule_files` and delivery routes. Use [PromQL aggregation](https://prometheus.io/docs/prometheus/latest/querying/operators/) to remove source dimensions, including `job`, `instance` and project labels. A missing, duplicate, failed or incomplete scrape should prompt an independent telemetry check. Suppress workload alerts until data is usable. Provide tunable examples for waiting, unresolved, review and overdue queues with a separate [pending duration](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/). The installation owner chooses actual thresholds and coverage. No default service-level agreement is introduced.

Mark alerts for a dedicated external on-call destination. Follow the [Alertmanager routing tree](https://prometheus.io/docs/alerting/latest/configuration/) and [route traversal](https://github.com/prometheus/alertmanager/blob/v0.28.1/dispatch/route.go). The first matching route must stop traversal. Explicitly exclude response alerts from every VibeOne webhook. In the isolated exercise, reject unexpected routing or any new incident. Keep credentials and customer identifiers out of templates and alerts. Review labels added by Prometheus and downstream routing before activation.

## Verification

Exercise permission boundaries and fixed output on an empty installation, project collisions, many incidents, old databases, repeated handovers, recovery with no action, mixed deadlines, UTC rollover, owner changes, reporting, verification, waiver and reopening. Inspect the query plan and confirm no side effects. Test rule boundaries, pending time, recovery, missing series and extra labels using [promtool tests](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/) and [the upstream fixtures](https://github.com/prometheus/prometheus/blob/v2.53.3/cmd/promtool/testdata/unittest.yml). In disposable Linux, use real Prometheus and Alertmanager with only local HTTP endpoints, temporary credentials and isolated storage to verify both firing and recovery.

## Implementation checks

The partial index selects only current work. SQLite uses the project, severity, status and earliest deadline for the second pass and looks up each eligible book by its project, kind and ID. A legacy store at `d179f47` created the database, reopened it after this upgrade and wrote a resolution. The upgraded store read the change with a matching schema version and a successful integrity check.

Type checking and 57 focused tests passed. Across 130 samples per scenario on a local in-memory database, the query median was 0.262 ms for 1,000 active cases and 0.263 ms with another 30,000 completed cases. Treat these as development observations. Actual cost also depends on open work and the number and size of eligible overdue books.

The [on-call guide](../../guides/response-metrics.md) includes the metrics-only activation, rule tests and isolated verification. Debian 13 arm64 with Prometheus and promtool 2.53.3+ds1-2 and Alertmanager and amtool 0.28.1+ds-1 passed 24 rule assertions and all five live checks. Five authenticated external firing and recovery pairs matched without creating any extra incident. No customer endpoint or notification policy was changed.
