# Service contract and recovery

## Authority

An administrator supplies one configuration file per instance. Projects use immutable uppercase keys. Member grants, approved service endpoints and credential references live outside user input. Resolve secret names from the environment or a mounted file. Identity keys, intake credentials, runner tokens and deployment receipt tokens are independent. Keep demo state separate. A browser session uses a short-lived opaque cookie, a same-origin custom header for writes and an expected host. API clients may send a user bearer token. Each route resolves the project again.

## Commands and facts

Scope the records, event log, id sequences, delivery queue and job leases by project. Use an immediate SQLite transaction for a command. A command names its type and supplies an expected `version` for edits. Use a strict schema and reject stale or forbidden changes before persisting. Record actor, subject, requirement, server timestamp, action and a concise explanation. The event and related subscription rows commit with the mutation. Network calls run outside the transaction and complete through a fresh version or lease check.

Keep immutable intake text and link several sources atomically. Preserve design history and named human decisions. Task dependencies must be unique, local and acyclic. Completion requires finished dependencies and evidence. A return to implementation must explicitly identify work to reopen. Submitted design and finished release snapshots cannot be overwritten.

## Side effects

A job freezes a prompt context with no secrets. Workers advertise available SDKs and claim one job with expiring ownership. Heartbeats transfer cancellation intent. Stale workers cannot finish attempts. Completion writes a bounded artifact and never advances a business phase. Before retry, inspect the retained checkout. Only a person can adopt a plan. Chat or webhook ingestion cannot enqueue coding work.

A release has an immutable target, artifact, fallback and environment checks. Use a unique attempt id in dispatch and receipt. On ambiguous delivery retain the attempt for reconciliation and avoid automatically deploying twice. Operators may record explicitly identified manual deployment evidence in a manual environment. After success check required resources with fresh observations. Active incidents block closure. A rollback has its own authorization and receipt.

Plugin consumers receive signed, minimal CloudEvents. Delivery attempts use the event id for idempotence and bounded retries. Operations probes use only configured URLs, verbs and queries, have deadlines and reject redirects. Store only sanitized summaries. Explicitly distinguish configuration, connectivity and health.
