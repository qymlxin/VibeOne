# 0003 · Distributed delivery with a small client core

[简体中文](0003-distributed-delivery.zh-CN.md) · [Previous decision](0002-delivery-platform.md)

## Decision and scope

Use a separate deployment profile for a company. Replace the single writer, in-memory session ownership and Node HTTP runtime of ADR 0002 in this profile. Keep the project boundary, human approvals and SDK rules. A previous local proposal put HTTP in Rust. The current requirement assigns network concurrency to Go and the single-threaded client core to Rust. The old pilot remains runnable on its own data. A reverse proxy over the old service would retain its single writer and would lose sessions on failover.

| Component | Responsibility | Failure boundary |
| --- | --- | --- |
| React web client with Rust compiled to WebAssembly | Render the workspace and compute local task readiness and dependencies deterministically | No secrets, native commands, server authority or background threads in the core. Revalidate every mutation on the server. |
| Load balancer and Go API replicas | Same-origin web and HTTP API, permissions, bounded requests, session rotation, queries, intake and workflow transactions | Any healthy replica accepts the next request. No sticky routing. |
| PostgreSQL per company | Member sessions, revisions, indexed project reads, deduplication, evidence, audit and outgoing event queue | One primary or a managed HA endpoint. No shared SQLite volume. Fail closed on an unavailable database. |
| Separate Go workers | Concurrent outbound integration, leases, bounded retries, signature verification at the consumer | A slow subscriber must not hold a transaction or block a web response. Delivery is at least once. |
| Isolated coding runner | Existing official Codex and Claude Agent SDK policy only | No ACP, command transport, protocol imitation or automatic approval. Do not advertise unsupported integrations. |

## Consistency and limits

Provide identical project policy and secrets to each replica. Bind a browser session to a revision and credential fingerprint. Authorize actor and project before reading any idempotency record. Within one transaction reserve the request key, lock the affected aggregate, check the submitted version and role, update records, add audit and enqueue any configured event. Conflicting payloads fail. Replays return the first result. Multiple replicas may accept independent writes. Keep per-company storage and project-qualified keys. The public entry point terminates TLS and enforces aggregate request limits. Bound each server's active requests and pool size separately.

Keep the pilot and the new database separate. No hidden fallback or concurrent writes across engines. Rehearse on an isolated database. Do not switch an existing customer until its required commands, identity, automation and history have been reconciled. Rollback during an evaluation means withdrawing the new endpoint and reopening the untouched pilot. Export and reconcile new writes before any production rollback.

## Evidence required

Test two independent API instances on the same database, rotating and revoking sessions between them, concurrent identical and conflicting writes, stale revisions, project isolation, worker contention and failure recovery. Verify the React journey and Rust calculations. Exercise the 25,000 requirement / 48 client workload. Record first request, steady state, operations, environment and errors separately. Previous measurements include connection queuing and are not a language benchmark.

## Research

[Orca](https://github.com/stablyai/orca) separates its client from remote execution. [Rust target support](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html) informs the pure client boundary. [pgxpool](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool) provides bounded concurrent access. [River](https://github.com/riverqueue/river) illustrates transactional work submission. Apply PostgreSQL [SKIP LOCKED](https://www.postgresql.org/docs/16/sql-select.html#SQL-FOR-UPDATE-SHARE) only to queue claims. See [OWASP session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) for browser cookie handling.
