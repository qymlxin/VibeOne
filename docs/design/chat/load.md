# Conversation read workload

[简体中文](load.zh-CN.md) · [Host contract](host-v1.md) · [Decision](../../adr/0004-chat-hosts.md)

Measure the same HTTP requests against a single Rust Host with SQLite and two Go Host processes sharing PostgreSQL. The lab creates fresh databases, uses only loopback ports and removes its own data. Run from the repository root with the chat build prerequisites and PostgreSQL tools on the path or set `PG_BIN`.

```sh
npm run verify:chat:load
npm run verify:chat:load -- --size 25000 --clients 48
```

Default to 240 turns and 48 concurrent clients. Use the TEST project without an execution node. Create up to 64 paused sessions, then enqueue and cancel each synthetic message through authenticated commands. Count historical turns, including their cancellations, as one record each. Keep the resulting queue empty. Setup time includes regular HTTP writes, database commits and validation. Skip all model calls.

Measure the most recent 40 turns of a session, the project space, cross-project activity and the health check separately. Alternate clients between the two Go origins. The Go health handler checks PostgreSQL connectivity. The local Rust health handler reports process availability. Before measuring each endpoint, restart the Host processes on their original ports and wait for readiness. The first wave starts after that readiness probe. Database servers and OS page caches stay warm. Run one explicit warm-up wave followed by five measured waves with the same concurrency. Each wave waits for all requests to finish.

Report elapsed milliseconds from the caller through parsing the JSON response. P50, P95 and P99 are nearest-rank percentiles over valid responses, rounded to two decimals. Count failed responses, bad content and network timeouts separately. Empty samples have null percentiles. Keep errors visible alongside percentiles. Do not retry measured requests. Repeat runs on an otherwise idle machine before setting a budget.

These numbers describe local conversation reads with short, cancelled messages. They exclude model latency, browser rendering, TLS and gateways. The requirements workload exercises different data and request paths. Compare its Traefik measurements only against runs of that workload.

## 2026-12-28 verification

The current command also measures [cross-project activity](overview.md). Repeating the 25,000-turn, 64-session run with 48 clients on the same Mac produced 2,688 valid responses with no errors or retries, including warm-up. Each cell is the first wave P95 followed by warm P95 in milliseconds. See [the raw result](read-times-2026-12-28.json) for hardware, setup times, P50, P99 and error counts.

| Host                |       History |        Space |      Activity |       Health |
| ------------------- | ------------: | -----------: | ------------: | -----------: |
| Rust + SQLite       | 21.53 / 10.07 | 12.98 / 8.35 | 11.81 / 10.94 |  4.75 / 5.02 |
| Go × 2 + PostgreSQL |  30.28 / 6.81 | 27.60 / 7.60 |  11.61 / 4.79 | 14.29 / 2.25 |

In the [first activity trial](overview-before.json), waiting for a serialized SQLite reader consumed the 32 in-flight request slots. Rust returned HTTP 503 for 14 of the first 48 requests and 85 of 336 total. Reserving a separate 64 slots for GET streams already known to be empty preserved the original request body budget. The measured sample is direct HTTP on a development machine with other work running. Use fresh deployments for sizing. Home now reads up to 24 titles in one call across authorized projects. The current project rail retains its normal refresh.

## Earlier three-endpoint measurement

On an Apple M4 Mac, run the command above with 25,000 turns, 64 sessions and 48 clients. The lab uses a release build of the Rust binary. Set CHAT_LAB_HOST to local or server to run one profile. [Recorded values](read-times.json) include P50 and P99. All 2,016 reads across both listed runs passed, including warm-up. These are single runs, not service guarantees.

| Host                | First page P95 | Warm page P95 | First space P95 | Warm space P95 |
| ------------------- | -------------: | ------------: | --------------: | -------------: |
| Rust + SQLite       |        9.77 ms |       5.21 ms |         9.32 ms |        6.92 ms |
| Go × 2 + PostgreSQL |       21.81 ms |       4.84 ms |        19.04 ms |        5.13 ms |

In a separate debug-to-debug comparison the SQLite planner originally searched every session’s historical turns to find a lease. The active-lease partial index resolves the project’s only active session once. First-wave space P95 changed from 723.60 ms to 53.49 ms. Keep the release comparison separate from the query change.
