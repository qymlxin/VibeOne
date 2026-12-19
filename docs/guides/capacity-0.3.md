# VibeOne 0.3.1 · Workspace opening and TLS gateway measurements

[简体中文](capacity-0.3.zh-CN.md) · [Original verification](release-0.3-verification.md) · [Run instructions](operations.md) · [27 machine-readable results](../../deploy/verification/0.3.1-capacity.json)

**Before agreeing to a service level, test the first workspace request and sustained use separately on the customer’s actual gateway.** With 25,000 requirements and 48 clients through Traefik, first-round p95 was 3,982 ms, later p95 was 195 ms and overall p95 was 202 ms. The combined figure hides the initial wait. These observations do not establish customer capacity or a general ranking of gateways.

## How to read the comparison

Measured on 20 December 2026 (UTC+8). Kept the 0.3.1 service from `9e6d190` and its lockfile fixed. The newer tool versions were `193e2e4` for plain HTTP, `ebb5ab6` for the TLS gateways and `427f901` for three shutdown repeats. Used Apple M4 ARM64, macOS and a Debian 13 ARM64 guest on the same host with three virtual CPUs and 4 GiB RAM. Both used Node 22.22.0 and SQLite 3.50.4. The two Linux gateways used NGINX 1.26.3 with one worker and Traefik 3.8.3 on ephemeral loopback sites with certificate verification. This is a source workload. The image runtime is listed in the original report.

Each client waits for a response before its next request. The 16, 32 and 48 client groups completed 4, 6 and 5 cycles respectively. Twelve calls per cycle include workspace, five queues, backlog, detail, comment, intake and both replays. `direct` starts after one warm-up cycle using one client. `pooled` also prepares a verified set of first-hop connections with simultaneous health checks. Preparation cost is separate. `HTTP` means no gateway. The last column counts new service connection events during the entire timed interval. Through TLS it measures the gateway’s connections to the service.

The three p95 columns show milliseconds for the first workspace request per client, subsequent workspace requests and all requests respectively. They exclude page rendering. One row represents one run. The report preserves distributions for every operation.

| Host | Gateway | Items | Clients | Start | First p95 | Later p95 | All p95 | New connections |
| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| macOS | HTTP | 5000 | 16 | direct | 169.39 | 25.46 | 33.79 | 15 |
| macOS | HTTP | 5000 | 16 | pooled | 20.65 | 18.38 | 36.76 | 0 |
| macOS | HTTP | 20000 | 32 | direct | 1610.27 | 115.20 | 114.47 | 31 |
| macOS | HTTP | 20000 | 32 | pooled | 147.77 | 214.61 | 250.18 | 0 |
| macOS | HTTP | 25000 | 48 | direct | 4270.57 | 193.51 | 208.06 | 47 |
| macOS | HTTP | 25000 | 48 | pooled | 272.95 | 861.32 | 587.50 | 0 |
| Debian | HTTP | 5000 | 16 | direct | 173.20 | 28.75 | 33.06 | 15 |
| Debian | HTTP | 5000 | 16 | pooled | 21.31 | 18.82 | 33.35 | 0 |
| Debian | HTTP | 20000 | 32 | direct | 1555.02 | 107.00 | 105.35 | 31 |
| Debian | HTTP | 20000 | 32 | pooled | 136.55 | 129.71 | 232.34 | 0 |
| Debian | HTTP | 25000 | 48 | direct | 3666.76 | 220.27 | 221.91 | 47 |
| Debian | HTTP | 25000 | 48 | pooled | 263.66 | 246.74 | 438.40 | 0 |
| Debian | nginx | 5000 | 16 | direct | 24.51 | 20.27 | 41.28 | 768 |
| Debian | nginx | 5000 | 16 | pooled | 21.39 | 35.74 | 42.69 | 768 |
| Debian | nginx | 20000 | 32 | direct | 163.75 | 138.81 | 245.65 | 2304 |
| Debian | nginx | 20000 | 32 | pooled | 134.20 | 140.51 | 252.37 | 2304 |
| Debian | nginx | 25000 | 48 | direct | 293.91 | 247.71 | 454.17 | 2880 |
| Debian | nginx | 25000 | 48 | pooled | 264.00 | 249.35 | 465.80 | 2880 |
| Debian | traefik | 5000 | 16 | direct | 161.71 | 39.90 | 35.02 | 15 |
| Debian | traefik | 5000 | 16 | pooled | 168.15 | 30.27 | 33.96 | 9 |
| Debian | traefik | 20000 | 32 | direct | 1302.57 | 127.57 | 128.85 | 31 |
| Debian | traefik | 20000 | 32 | pooled | 833.94 | 163.85 | 169.14 | 12 |
| Debian | traefik | 25000 | 48 | direct | 3982.45 | 194.96 | 201.51 | 48 |
| Debian | traefik | 25000 | 48 | pooled | 1056.81 | 255.78 | 353.99 | 6 |

## What still needs checking

- All 27 runs completed 56,256 measured requests in total. After reopening SQLite, all unique ticket, comment, idempotency and audit counts matched and integrity checks passed. The 48-client runs retained 241 tickets and 241 comments each, including the warm-up. The two intentionally failing budget runs were separate.

- On plain Debian HTTP with 32 clients, new connection events reached p95 at 1,373 ms after the start signal. The interval from workspace request recognition to response finish had p95 of 5.56 ms. Timings point to substantial waiting outside that interval. They do not isolate a single cause. With a prepared pool, the first group improved but sustained use was sometimes slower. NGINX opened a new service connection per measured request in this setup. Traefik reused many connections. Retest cold bursts, steady arrivals, timeouts and connection limits together.

- One Traefik run with 48 clients took over a minute including shutdown, while its measured client phase was 10.37 seconds. After releasing lab clients and the temporary proxy before closing the service, three repeats took 15–16 seconds each in total. Shutdown and restart verification took 362–379 ms. Opening p95 remained 3,754–3,803 ms. The cleanup change leaves user-facing latency unresolved.

- Repeat with production-like network distance, storage, identity, workload mix, gateway version, TLS and monitoring. Use approved test data, measure loss and error rates under sustained arrivals and define separate first-request and steady-state objectives. Keep results with the site acceptance record.

```sh
npm run verify:load -- --size 25000 --clients 48 --cycles 5 --gateway traefik --start direct
npm run verify:load -- --size 25000 --clients 48 --cycles 5 --gateway traefik --start pooled
```
