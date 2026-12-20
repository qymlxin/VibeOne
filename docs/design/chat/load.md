# Conversation read workload

[简体中文](load.zh-CN.md) · [Host contract](host-v1.md) · [Decision](../../adr/0004-chat-hosts.md)

Measure the same HTTP requests against a single Rust Host with SQLite and two Go Host processes sharing PostgreSQL. The lab creates fresh databases, uses only loopback ports and removes its own data. Run from the repository root with the chat build prerequisites and PostgreSQL tools on the path or set `PG_BIN`.

```sh
npm run verify:chat:load
npm run verify:chat:load -- --size 25000 --clients 48
```

Default to 240 turns and 48 concurrent clients. Use the TEST project without an execution node. Create up to 64 paused sessions, then enqueue and cancel each synthetic message through authenticated commands. Count historical turns, including their cancellations, as one record each. Keep the resulting queue empty. Setup time includes regular HTTP writes, database commits and validation. Skip all model calls.

Measure the most recent 40 turns of a session, the project space and the health check separately. Alternate clients between the two Go origins. The Go health handler checks PostgreSQL connectivity. The local Rust health handler reports process availability. Before measuring each endpoint, restart the Host processes on their original ports and wait for readiness. The first wave starts after that readiness probe. Database servers and OS page caches stay warm. Run one explicit warm-up wave followed by five measured waves with the same concurrency. Each wave waits for all requests to finish.

Report elapsed milliseconds from the caller through parsing the JSON response. P50, P95 and P99 are nearest-rank percentiles over valid responses, rounded to two decimals. Count failed responses, bad content and network timeouts separately. Empty samples have null percentiles. Keep errors visible alongside percentiles. Do not retry measured requests. Repeat runs on an otherwise idle machine before setting a budget.

These numbers describe local conversation reads with short, cancelled messages. They exclude model latency, browser rendering, TLS and gateways. The requirements workload exercises different data and request paths. Compare its Traefik measurements only against runs of that workload.
