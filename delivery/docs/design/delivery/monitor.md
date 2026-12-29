# Continuous read-only resource checks

Take the readable history strip from [Uptime Kuma](https://github.com/louislam/uptime-kuma), consecutive failure and recovery thresholds from [Gatus](https://github.com/TwiN/gatus), and the pending state from [Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/alerting_rules/). Keep missing data distinct as in [Grafana](https://grafana.com/docs/grafana/latest/alerting/fundamentals/alert-rule-evaluation/). External Alertmanager routes remain independent.

## Contract

Administrators opt in per existing resource in the connection catalog. One rule per resource. Select interval, consecutive unsuccessful samples, healthy recovery count and severity. Reuse only the validated server-side read probe. Never copy an endpoint or secret into a monitoring rule. Preserve release observation checks separately. Scheduled samples never count as manual release approval, source selection or operator evidence.

Bound concurrent reads, avoid overlap with manual probes and avoid replaying missed periods. Persist next due time, latest summary and at most 24 timestamped status and latency samples per resource. Reset streaks across long gaps, policy changes and maintenance. Consecutive unhealthy or unknown results open a single incident per active rule. Only consecutive healthy samples can close it. Do not create an audit event or notification for every poll. Existing incident subscriptions, correlation, blocking and follow-up intake apply. Old incidents whose source changed require manual resolution with a reason.

Operators can pause with a recorded reason for a bounded interval or resume early. A pause never closes an incident. Compare policy identity and operator revision independently of background samples. Discard readings completed after a control change. Restored monitors wait for explicit resumption. Single-writer scheduling stops before database close. Project-level metrics expose counts without customer text.

## UI and acceptance

The infrastructure catalog gets a recurring-check card with no secret fields. Each monitored resource shows a separate compact status strip, recent history, rules and a details button. A dialog explains the latest result, next run, thresholds, linked incident state and sample list. Operators have a maintenance form with a duration and reason, busy, failure and retry states. All members can inspect. Mark monitored incidents and explain automatic recovery or manual closure after retirement. Verify keyboard, zero samples, pending, recovery, maintenance, restore hold, long text and narrow layouts in both themes.

Use deterministic clocks, a real loopback service, a cold restart, a backup restore, two projects and concurrent requests. Assert event uniqueness and no silent promotion or disclosure. Do not configure any real customer endpoint during development.
