# Comparing two delivery API replicas

[简体中文](cluster-performance.zh-CN.md)

## Question and controls

Does sharing PostgreSQL between two Go API processes change queue and write latency under the existing load lab? Keep the original single-process run as the default. Add `--cluster` to the same command. Both modes share the synthetic requirement generator, clients, one warm-up, twelve checked operations per cycle, optional connection pooling, first-cycle and later percentiles and budgets. Exclude compilation, migration, seeding, startup and recovery checks from the timed interval. This is a single-host comparison. It cannot establish cross-host capacity or database failover.

Use ephemeral loopback API ports. Direct clients alternate replicas by client index. For gateway runs, keep the existing local TLS and routing policy. Expand only the lab copy to a two-member [NGINX upstream](https://nginx.org/en/docs/http/ngx_http_upstream_module.html) or a Traefik service with both URLs. No changes to enterprise gateway templates or UI.

Validate query semantics outside the timed interval. Use the original SQLite queue and backlog functions on the exact fixture to compute the first client's reference pages. Compare complete pages and the requirement body from both recovered replicas. Completed requirements count towards release history. Sort the backlog by priority and due date before recency. Record the UTF-8 response body size for each warm-up request before timing. Workspace integrations, notifications and detail panels vary between profiles. The results cover the same actions and shared fields and cannot establish feature parity or isolate the effect of the implementation language.

## Isolation and durability

1. Create an owner-only private directory with a fresh [checksummed PostgreSQL cluster](https://www.postgresql.org/docs/16/app-initdb.html). Disable [TCP listeners](https://www.postgresql.org/docs/16/runtime-config-connection.html) and use a private Unix socket. Ignore caller database settings. Build the Go binary locally, generate fresh synthetic credentials, migrate and [copy](https://www.postgresql.org/docs/16/sql-copy.html) the same ordered fixture from a temporary scratch store. Populate the matching audit and counter and refresh query statistics.
2. After timing, stop both processes and shut down PostgreSQL cleanly. Run [offline page checks](https://www.postgresql.org/docs/16/app-pgchecksums.html), restart PostgreSQL, start two fresh API processes and replay the original warm-up through each. Both must return the original comment and intake IDs without adding rows.
3. Verify persistent requirement, intake, comment, idempotency and audit totals and comment receipts. Include the warm-up exactly once. Report database size and successful recovery checks separately from latency. Fail the run on any mismatch. Clean up processes before removing their private files.

Use PostgreSQL 16 tools on PATH or set `PG_BIN` to their directory. The optional integration suite runs with `VIBEONE_CLUSTER_LOAD_LAB=1`. Small runs verify correctness only. For comparisons keep machine, dataset, concurrency, cycles, gateway version and connection policy constant.

## Longer runs

A five-cycle comparison can finish in under a second on the distributed profile. Repeat with `--cluster --cycles 128` and the same 48 clients for 73,728 timed requests. Keep a bounded sample array and verify every receipt after restarting PostgreSQL. Allow at most 128 cycles per client in the isolated cluster harness. Preserve the pilot's existing limit. Publish the longer run separately without extrapolating throughput as guaranteed capacity.
