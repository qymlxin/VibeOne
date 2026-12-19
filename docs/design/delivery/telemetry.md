# Operational evidence and service metrics

## Read-only maintenance advice

During release and observation, allow an operator to preview a snapshot of recent probe summaries and unresolved incident counts associated with the plan. No unknown response text, query, host address, secret reference, raw log, individual alert message, operator identity or receipt content may enter the generated snapshot. Include the environment ID, each configured resource ID, status, timestamp, measurement summary, deployment relevance and counts by severity. Redact deleted resources and changed checks.

Sharing is off by default. A single explicit SRE request can provide the digest of the displayed snapshot. Rebuild and verify atomically, reject changes, and retain the exact shared snapshot with the run. Keep raw input out of audit messages. Do not propagate a previous SRE summary to another role. Advice never approves, applies or verifies an action. Continue enforcing every human gate.

## Project monitoring

Offer an opt-in, project-token-only endpoint at `GET /api/metrics/{project}` using [Prometheus text format 0.0.4](https://prometheus.io/docs/instrumenting/exposition_formats/). Use gauges and [bounded labels](https://prometheus.io/docs/practices/naming/). Export stage counts, intake and incident states, runner availability, run queues, ambiguous deployments, extension delivery failures and resource freshness. Never emit project names, account or ticket IDs, application content or high-cardinality paths. Authorization is independent from alert submission. A scrape only reads stored state, without probes or model requests.

[Incident response metrics](response-metrics.md) extend this scrape with current waits, handovers, missing reviews and open or overdue corrective actions. Their optional alerts use a separate external on-call destination to avoid creating incidents in the same queue.

## Interaction checks

Validate #telemetry in both themes at 320px and desktop widths. Show the Prometheus scrape path and configuration status in the established integration list. Place an initially unchecked disclosure near the SRE role with human-readable summaries, no data, credential-free screenshots, stale review and refresh states. Verify the actual worker prompt with a fixture and parse the exported metrics using a separate consumer.
