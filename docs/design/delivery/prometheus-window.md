# Continuous Prometheus acceptance

A single good point can mask a failure during a deployment. Operators need a bounded set of fresh samples for every expected series. A time series is one metric with one distinct set of labels. Keep instant PromQL for existing dashboards. Offer a separate, opt-in continuous check for recorded gauges and availability.

## Why inspect raw samples

The [Prometheus query model](https://prometheus.io/docs/prometheus/2.55/querying/basics/) allows step evaluations to reuse a previous point during lookback. A filled evaluation grid can hide missing scrapes. The [HTTP API](https://prometheus.io/docs/prometheus/latest/querying/api/), [2.53.3 router](https://github.com/prometheus/prometheus/blob/v2.53.3/web/api/v1/api.go) and [engine](https://github.com/prometheus/prometheus/blob/v2.53.3/promql/engine.go) support a single instant query of a range selector, returning a matrix with individual sample times. Use the matrix as evidence of coverage. Support both the older inclusive left boundary and the [current open left boundary](https://prometheus.io/docs/prometheus/latest/querying/basics/).

[Argo Rollouts](https://github.com/argoproj/argo-rollouts/blob/master/metricproviders/prometheus/prometheus.go) checks warnings separately from the values. Reject incomplete responses locally without storing warning text. For complex expressions such as error ratios, use [recording rules](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/) under the monitoring team’s control. Coverage then refers to the recorded series. Source scrape health needs its own check.

## Contract and lifecycle

1. A `prometheus` resource has exactly one of `query` or `window`, a fixed service URL, optional host bearer reference, numeric threshold and `gte` or `lte`. Existing instant resources retain their serialized shape, credentials and GET endpoint. A partial response, warning, missing sample or malformed number cannot pass either mode. Keep new checks independent of mandatory production HTTP acceptance.

2. A window contains a `metric`, one to eight exact `labels` with unique names, `seconds` from 15 to 3600, `expectedSeries` from 1 to 32 and `maxGapSeconds` from 3 to 300. The maximum gap may cover at most one third of the window. Require at least `ceil(seconds / maxGapSeconds)` points per series, at most 16,384 points in total. Fail validation when even minimum coverage exceeds that budget. Do not accept regular expressions, user-supplied operators, ranges, functions, offsets or paths in metric names.

3. Build one exact selector from those fields. Use a fixed HTTPS or loopback base, POST form data to `/api/v1/query` with the selector, whole-second evaluation time and five-second server timeout. Allow seven seconds end to end and 4 MiB decoded. No redirects, cache, request overrides, interpolated URLs or arbitrary expression entry in this mode. Require complete HTTP 200, fresh Date, JSON and each expected series once. Reject mixed types, empty series, stale or future points, mismatched labels, repeated or unordered timestamps, and gaps at either edge or between consecutive samples. Missing evidence is unknown. For complete evidence, compare the lowest or highest point as appropriate. One bad sample makes the result unhealthy.

4. Keep only counts, timing, policy minima or maxima and the measured extreme in the result and frozen observation. Keep service addresses, metric names, query text, labels, secrets and response bodies out of resource views, monitoring summaries, incidents, AI context, events and delivery snapshots. Bind observations by resource revision. Treat the administrator plan, host configuration and local destination review as private.

5. Scheduled samples drive [monitor incidents](monitor.md) only. Release closure requires a matching manual success for this attempt. The full window must start after the latest successful receipt, supplementary approval and applicable incident recovery. Display the earliest eligible UTC time while waiting. A successful result expires one window after evaluation, capped at ten minutes. A planned rollback remains available when checks fail.

## Interface before implementation

Reuse the infrastructure editor and its sticky action footer. Default to the current PromQL field. **连续窗口验收** switches to a metric, exact label rows, duration, maximum gap and expected series count. Default to 300 seconds, 45 seconds and one series. Explain seconds, coverage and recording rules next to the inputs. Show the comparison and threshold in either mode. Focus errors and preserve corrections through retry. Explicitly drop hidden mode fields from the plan. Keep window mode selected on replacement, with private fields empty.

Use the resource row for unchecked, loading, incomplete, breached, expired and healthy states with a mode label. Use the existing release blocker for incomplete time coverage. Validate an independent study at 1440, 1280, 390 and 320 px in both themes, keyboard, Escape, failure and retry. Inspect screenshots before coding. Exercise real local HTTP, plans, monitoring, closure evidence, browser downloads and a disposable Prometheus server.

## Verification record

Five prototype combinations covered both themes, desktop and mobile, keyboard input and retry. The application passed typecheck, build, 102 focused tests and 17 Chrome scenarios. Tests include manual and scheduled readings, stale data, access, warning and partial responses, release timing, incident recovery, tampered proofs, legacy plans and business checks. The WATCH activation exercise restored the previous inventory after rollback.

The [live lab](../../guides/prometheus-window.md) passed five groups on isolated Debian 13 ARM64 with Node 22.22.0 and Prometheus 2.53.3. It used two series and 30 real samples over 15 seconds. It exercised a transient dip, a gap, a stopped series, unexpected cardinality, scheduling and a stopped service. Only local fixtures were used.
