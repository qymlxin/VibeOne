# Read-only checks for data services and traces

## Run the same check for release and incident decisions

Reuse the project resource inventory, environment, owner, manual probes, scheduled incident thresholds and fresh release evidence. Store only a bounded health summary. A timeout, missing fields, partial query or authentication error is unknown. Never include queries, credentials, addresses, customer keys, documents, spans or raw errors in the evidence. An unknown reading blocks a release just like an unhealthy one.

- Use [mysql2](https://github.com/sidorares/node-mysql2) with [identity verification](https://dev.mysql.com/doc/refman/8.4/en/using-encrypted-connections.html), a dedicated account and a fixed `SELECT 1`. No database selection, file transfer or extra statements. Continue to use Prometheus for deeper [exporter](https://github.com/prometheus/mysqld_exporter) diagnostics.

- Use [node-redis](https://github.com/redis/node-redis) with a named [ACL user](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/) and [PING](https://redis.io/docs/latest/commands/ping/) only. Require TLS 1.2 or newer, trusted CA and matching DNS name for both drivers. Close each socket under an overall deadline without connection retries.

- Read `GET /_cluster/health` for [Elasticsearch](https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-cluster-health) or [OpenSearch](https://docs.opensearch.org/latest/api-reference/cluster-api/cluster-health/). Use Bearer or ApiKey and require green by default. Allow yellow explicitly on single-node deployments. No access to index contents.

- Search [Tempo](https://grafana.com/docs/tempo/latest/api_docs/) by a fixed TraceQL failure predicate with Unix-second boundaries and at most one result beyond the allowed count. Isolate tenants with an optional single `X-Scope-OrgID`. Count unique traces and disclose the lower bound on overflow. This is a sample of instrumented requests. Pair it with an independent business endpoint for release.

## Interaction and verification

Add four searchable cards to the infrastructure tab. Use the existing grid, neutral borders and focus ring. The dialog starts with resource identity and ownership, then shows DNS, port and user, or service URL and thresholds. Default ports are 3306 and 6379. Show TLS, permission and offline credential hints without a password field. Keep validation inline and drafts on errors. Include the types in resource filters and preserve loading, empty, retry and read-only states. Validate keyboard, theme and 320 px width on the prototype before applying it. Exercise isolated TLS services and bounded HTTP fixtures before packaging.

## Native Elasticsearch exercise

Extend the disposable search exercise to a stock standalone Elasticsearch archive. Bind to random loopback ports and a private configuration with a temporary setup account. Issue a short-lived API key limited to cluster monitoring. Verify that missing authorization yields unknown, the authorized read can observe green and yellow, and recovery after replica adjustment still works. No requests use customer URLs. Keep archives and test credentials outside the distribution.
