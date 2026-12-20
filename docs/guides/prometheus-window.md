# Verify continuous Prometheus samples after deployment

[简体中文](prometheus-window.zh-CN.md) · [Design](../design/delivery/prometheus-window.md) · [Connection plans](connections.md) · [Operations](operations.md)

A service can drop below its threshold and recover before the operator checks it. A continuous check evaluates every raw numeric sample over a fixed interval and detects coverage gaps. Keep a separate [HTTP business check](business-checks.md) on every production target.

## 1. Select a metric

In Prometheus, inspect the metric and matching labels with the monitoring team. A series is one metric with one unique set of labels. In this example, `up{job="orders",environment="stage"}` selects two replicas. Each must stay at 1. This proves Prometheus could scrape both targets. It says nothing about a business transaction.

Use the [Prometheus instant API](https://prometheus.io/docs/prometheus/latest/querying/api/) with a range selector to retrieve the underlying samples. Stepped evaluation can reuse an older point during the [lookback period](https://prometheus.io/docs/prometheus/latest/querying/basics/). For a calculated error rate, create a trusted [recording rule](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/) first and check its output metric. A recording rule proves only its own output coverage. Monitor the source scrape separately.

A count alone cannot identify the same replicas across checks. If identity matters, register a resource for each exact instance label with **预期序列数** set to 1. Changes during rolling updates can produce extra series. Keep the check until old samples leave the window, or choose a stable recording rule with appropriate aggregation and separate health checks.

## 2. Configure a fixed source

Sign in as a project administrator. Under **集成与插件 → 配置接入 → 基础设施 → Prometheus**, fill in the ID, display name, environment, owner and service base address. Use trusted HTTPS or HTTP on the workspace’s own loopback interface. Include the approved proxy prefix if needed. Omit `/api/v1/query`, credentials, query strings, fragments and encoded paths. Disable response caching. Keep clocks synchronized. Use a dedicated read-only Bearer credential from a private file on the host when required.

Check **连续窗口验收**. Enter one metric name and one to eight exact `name=value` labels, one per line. Use unique names. Avoid wildcards, regular expressions, spaces, quotes, operators, personal data and secrets. Set the interval, largest permitted gap, number of series and threshold. The following entry in `projects[].resources` corresponds to the [WATCH example](../../deploy/examples/prometheus-window.connections.json). `bearer` references a file, never a literal token.

```json
{
  "id": "orders-up",
  "type": "prometheus",
  "name": "Orders service health",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://metrics.example",
  "bearer": "ORDERS_PROM_READ",
  "window": {
    "metric": "up",
    "labels": [
      {
        "name": "job",
        "value": "orders"
      },
      {
        "name": "environment",
        "value": "stage"
      }
    ],
    "seconds": 300,
    "maxGapSeconds": 45,
    "expectedSeries": 2
  },
  "operator": "gte",
  "threshold": 1
}
```

Choose 15–3,600 seconds, a maximum gap of 3–300 seconds no larger than one third of the window, and 1–32 series. Allow for scrape jitter and network delay. The accepted gap includes both edges of the window and the age of each last sample. Each series needs at least `ceil(seconds / maxGapSeconds)` samples, seven here. The total cap is 16,384 points. A 15-second scrape typically yields about 20 points per series in five minutes.

Old configurations keep the `query` field and instant GET behavior. This mode accepts one scalar or a nonempty vector with a recent evaluation timestamp. The server can reuse old points. Restrict proxy access logs, since instant expressions are in the query string. To upgrade, replace the resource at the same ID and explicitly enable the window. Fill in the private fields again. Clearing the checkbox and supplying a reviewed PromQL query returns to instant mode. Plans cannot mix modes or silently remove an existing continuous check.

## 3. Review, activate and roll back

For a dry run, choose **为新项目配置**, enter `WATCH`, import the example and review five additions. They are an HTTP business check, the two-series window, a schedule, a dependency and a manual practice environment. On a disposable host with dependencies installed, use a new private directory.

```sh
D=.vibeone/watch-review
F=deploy/examples/prometheus-window.connections.json
npm run -s instance:init -- --project WATCH --dir "$D" --name Watch --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

Expect two destinations, one missing operator credential and no issues. Check the destination, exact selector in the private plan, `selectorDigest`, window, comparison and threshold in the host review. Replace the example addresses before real use. The downloaded plan, CLI output and activation history can include private data. Restrict access. For the actual instance, follow [offline activation and rollback](connections.md) including the private credential file, backup, service stop, fresh review, approval, restart and `/readyz`. A configuration rollback restores connections. It does not change service traffic or monitoring data.

## 4. Resolve a result

In **资源目录**, filter by Prometheus and select **立即检查**. Administrators, operators, reviewers and developers can run checks. Viewers can read results. The equivalent authenticated `POST /api/projects/WATCH/probes/orders-up` accepts an empty object, without overrides or query parameters. A continuous read sends one form POST to the approved service at `/api/v1/query` with a generated selector, an evaluation time rounded down to the second and `timeout=5s`. The overall deadline is seven seconds and the decoded body limit is 4 MiB.

| State | What to check |
| --- | --- |
| Healthy | Every expected series has complete coverage. For `gte` even the minimum passed. For `lte` even the maximum passed. |
| Unhealthy | At least one valid point crossed the threshold. Inspect the time series and incident history. A later recovery does not erase the excursion. |
| Unknown | Check access, clocks, stale or incomplete data, labels, sample counts, gaps, duplicates, mixed data types, API warnings or limits. Require complete JSON from HTTP 200, a valid `Date` within 30 seconds and an absent or zero `Age`. |
| Expired | A manual success is older than the window or ten minutes, whichever is shorter. Run the check again. |

Add **定时巡检** for the resource ID. In this example, three consecutive unhealthy or unknown readings open an incident and two healthy readings resolve it. The schedule runs each minute. The window covers five minutes, so readings overlap. A dip stays visible until it leaves the window. Automatic results never authorize closure.

## 5. Verify the release and repeat the lab

Add the resource to the environment checks before release approval. The entire window must start after the most recent deployment receipt, incident recovery and supplementary approval. A receipt at 12:00:00.500 UTC permits the first five-minute check at 12:05:01 UTC if no later recovery or approval intervenes. Inspect **上线观察项** for the earliest UTC time. Run the check manually after that time and before closing. During the wait a healthy reading can include earlier data. The rollback request remains available. A policy or destination change invalidates older samples.

The delivery archive contains a resource revision, window end, limits, sample count, largest observed gap and worst value. Results, audit records and release evidence exclude service addresses, selectors, labels, credentials and response bodies. Keep those details out of visible names, manual comments, upstream logs and exception messages.

With server dependencies installed and `prometheus` on PATH in a disposable environment, run the following. It starts a private loopback exporter and a temporary Prometheus data directory, waits for 17 scrapes, then closes both services and removes its data.

```sh
node --experimental-strip-types scripts/prometheus-window-lab.ts
```

All five groups passed on isolated Debian 13 ARM64 with Prometheus 2.53.3 and Node 22.22.0. The 15-second check read 30 samples from two series. It detected a transient dip after instant recovery, a collection gap, a stopped series, an unexpected series count and a stopped service. Scheduled isolation and result redaction also passed.
