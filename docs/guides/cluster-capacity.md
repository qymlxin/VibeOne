# Two API replicas with 25,000 requirements

[简体中文](cluster-capacity.zh-CN.md) · [Raw reports](../../deploy/verification/cluster-capacity.json) · [Method](../design/delivery/cluster-performance.md) · [Deployment](cluster-deploy.md)

## Results

With 48 concurrent clients behind Traefik, opening workspace P95 fell from 3,914.05 to 45.38 ms. Subsequent workspace P95 fell from 184.35 to 19.79 ms. The Traefik comparison reports each metric's median across three runs per profile. P95 is the duration at or below which 95% of samples completed. Opening times include new connections and queueing. Builds, seeding, startup and warmup are outside the timed interval. These numbers describe a synthetic local workload.

| Entry and service                   | Opening workspace P95 ms | Subsequent workspace P95 ms | All requests P95 ms | Requests/s |
| ----------------------------------- | -----------------------: | --------------------------: | ------------------: | ---------: |
| Traefik · 0.3.1 pilot               |                  3914.05 |                      184.35 |              188.21 |     274.34 |
| Traefik · two replicas              |                    45.38 |                       19.79 |               23.76 |    4195.75 |
| Direct HTTP · pilot, one run        |                  4046.79 |                      182.74 |              183.66 |     279.14 |
| Direct HTTP · two replicas, one run |                    37.23 |                       14.43 |               21.58 |    5115.78 |
| NGINX · pilot, one run              |                   259.82 |                      255.83 |              508.90 |     289.29 |
| NGINX · two replicas, one run       |                    45.80 |                       20.57 |               24.71 |    4151.63 |

Opening Traefik P95 values were 3923.30, 3914.05 and 3911.25 ms on the pilot and 43.06, 45.38 and 58.45 ms with two replicas. The respective median P95 values were 187.48 and 22.54 ms for release history, 187.24 and 32.21 ms for search, and 184.34 and 15.43 ms for comment writes.

## Where the pilot waited

- With Traefik, the median pilot P95 for time from measurement start until the server observed a new connection was 3750.09 ms. Its median P95 from HTTP request event to local response finish was 7.08 ms. The first clock is relative to the experiment start. The second covers all cycles. These are unpaired samples. Subtracting them cannot yield gateway time.
- Direct requests also took over four seconds to open. In a separate run, all 48 preconnected client sockets to Traefik were reused. Opening P95 still reached 3969.18 ms at 274.73 requests/s. The measurements point to waits before pilot HTTP handling. Synchronous database work, event loop scheduling and connection reuse can each contribute. The pilot saw 2880 upstream connection events behind NGINX and 47 behind Traefik. Ranking gateways by opening latency alone would ignore this difference.
- The distributed profile changed storage, concurrency, projections and indexes together. Warmup workspace bodies fell from 4424 to 3027 bytes and detail bodies from 5350 to 5161 bytes. Integrations, personal notifications and other peripheral data still differ. These measurements cannot isolate the benefit of Go, PostgreSQL or any gateway.

## Workload and correctness

Runs were sequential on an Apple M4 with 24 GiB on macOS 26.6.2 using Node.js 22.22.0, Go 1.26.12, PostgreSQL 16.15, NGINX 1.27.5 and Traefik 3.8.3. The pilot used one Node.js server and SQLite. Two Go API processes shared one PostgreSQL instance. Each run used fresh isolated storage, the same 25,000 synthetic requirements, 48 identities, bearer authentication, one warmup and five cycles per user. Each cycle requested the workspace, five requirement queues, backlog, detail, comment and replay, then intake and duplicate. Each run timed 2880 requests. Gateways used local TLS. Direct requests assigned replicas by client.

Earlier trials with incomplete release history or concurrent image builds were excluded. Reference pages came from the pilot using the same synthetic records. After restart both Go processes returned the same six complete page objects and requirement body for the first client. Checks covered order, fields and totals of 10,000 active, 208 personal, 5,000 reviews, 15,000 releases, 1,087 search matches and 10,000 backlog. Warmup replay, database integrity, audit and receipt counts were verified. Every recorded run passed HTTP and application assertions.

A separate 128-cycle Traefik run with two replicas completed 73,728 requests in 16.97 seconds at 4344.26 requests/s. Overall P95 was 21.42 ms and P99 was 29.60 ms. After restart, 6145 receipt sets including warmup and 37,290 audit rows matched expectations. The exercise excludes models, external delivery, cross-host networks, customer database failover and prolonged steady load. Rerun with the customer's read, write and message mix before deployment.

## Reproduction

Install the listed tools and workspace dependencies as a regular user. Set `PG_BIN` or put PostgreSQL tools on PATH. Run the first two commands in alternating order for three rounds. Omit `--gateway traefik` for direct requests or use `--gateway nginx`. The short comparison used revision `a7d988b`. The longer run used the same service with the extended harness from `50ab629`.

```sh
npm run --silent verify:load -- --size 25000 --clients 48 --cycles 5 --gateway traefik
npm run --silent verify:load -- --cluster --size 25000 --clients 48 --cycles 5 --gateway traefik
npm run --silent verify:load -- --size 25000 --clients 48 --cycles 5 --gateway traefik --start pooled
npm run --silent verify:load -- --cluster --size 25000 --clients 48 --cycles 128 --gateway traefik
```
