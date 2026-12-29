# Manage traffic across multiple paths

[简体中文](gateway-routes.zh-CN.md) · [Connections](connections.md) · [Host requirements and recovery](runtimes.md) · [Certificates and DNS](domain-health.md) · [Design](../design/delivery/gateway-routes.md)

Use an independent receiver per managed NGINX, Traefik, Caddy or HAProxy listener, behind a trusted TLS ingress. The operator owns a dedicated host name, loopback listener, local upstream allowlist, configuration and release store. Keep gateway controls, credential files and CI isolated. The route editor has no network or deployment action.

## 1. Define the host policy

In **接入配置 → 发布与网关 → 接入向导**, select your gateway and supply the normal receiver settings. Enter the first prefix, private upstream aliases and addresses and initial percentages. Pick **添加路径** to allow specific pools on each additional path. Select a path to switch back. Newly added paths have no default authorization. In multi-path mode an unchecked alias cannot receive traffic on that path. A checked alias with zero weight can be enabled in a later release. Confirm all standby authorizations and any root rule on the review page.

Register 2–8 paths in `profile.paths`, with up to 32 distinct upstreams across the listener. Each path activates 1–8 authorized aliases with positive integer percentages totaling 100. Prefixes start and end with `/`, with at most 90 characters. Use letters, digits, underscores and hyphens within a segment. In multi-path mode `profile.prefix` only bounds the set. The wizard computes its longest common directory. Only an explicit `/` entry receives other paths. A single-prefix profile keeps its previous syntax and rendering.

For example, the [private Traefik profile](../../deploy/examples/runtime/multi/config.json) permits simultaneous checkout and billing changes while pinning the admin path to one upstream. The [initial file](../../deploy/examples/runtime/multi/orders.json) and [reviewed change](../../deploy/examples/runtime/multi/candidate/orders.json) apply these percentages.

| Path | Allowed aliases | Initial | Candidate |
|---|---|---|---|
| `/orders/` | `blue`, `green` | blue 100% | blue 25%, green 75% |
| `/orders/admin/` | `internal` | internal 100% | internal 100% |
| `/billing/` | `blue`, `green` | green 100% | blue 100% |

Multi-path rules match case-sensitive complete segments in canonical URLs. `/orders/admin` and `/orders/admin/42` select `internal`, `/orders/administer/` selects the orders split, and `/orders-old` gets 404. The upstream receives the full path by default. If a service expects `/` beneath its public mount, [choose prefix removal per route](gateway-prefix.md). Keep URI normalization and access policy at the ingress, including rejection of ambiguous encodings or repeated separators. Never rely on a path to authorize requests. Each active upstream must serve its own relative health endpoint, e.g. `/orders/admin/healthz`. Avoid any parent check URL matched by a more specific rule.

## 2. Separate private settings and CI files

Keep **config.json** on the receiver host, protected from the app and CI. The traffic file contains active percentages only. The [editing template](../../deploy/examples/runtime/multi/orders.traffic.json) lists the public target, profile fingerprint, allowed aliases and reference split. Treat the latter two files as internal deployment material. The setup template has no verified reference digest. Follow the [connection plan procedure](connections.md) for protected host activation. A change to addresses, allowed aliases, paths, probe location or driver policy requires a new binding, initial rendering and approval. Reconcile prior attempts first. A weight-only change within policy uses the same receiver.

For a local exercise, run the following from the delivery module root (`delivery/`) with dependencies installed. It creates only private OCI layouts and never starts a gateway. `pack-route` reads bounded regular files, validates every path against the template and packages only the normalized `routes/orders.json`. It takes the workload name from the template. CI should independently pin the template and expected target.

```sh
umask 077
EX=deploy/examples/runtime/multi
OUT=$(mktemp -d)
npm run -s runtime -- target "$EX"
npm run -s runtime -- pack-route "$EX/orders.traffic.json" "$EX/orders.json" "$OUT/initial.oci"
npm run -s runtime -- pack-route "$EX/orders.traffic.json" "$EX/candidate/orders.json" "$OUT/next.oci"
```

The example manifests have these digests in order. Changing the file contents changes the digest. Record CI’s actual output separately.

```text
sha256:8024dcdc8d17bdd8f5067ff51f060b7d5a54658837720c1b6cbcb3d4882733e0
sha256:1dde08a9f016352476f0ecf279b9b33408438463bcb4d36b281f31a479af9d78
```

## 3. Edit an existing revision

On the receiver, first confirm the current digest using `inspect`. Set `R` to its dedicated directory and `OLD` to the independently verified active digest. The following read-only export validates the staged release contents against that digest. An export alone does not verify the running listener. Use a fresh output filename.

```sh
npm run -s runtime -- inspect "$R"
npm run -s runtime -- traffic "$R" "$OLD" > orders.traffic.json
```

Use **发布与网关 → 调整分流** in the same project. Select the exported template. A different registered target or a mismatch with a recent runtime reading blocks export. If the most recent sample is older than ten minutes, missing, or the destination is new, the editor shows what has not been verified. Recheck the host before release. Adjust authorized percentages path by path, choose **比较变更**, and check both changed and retained routes before downloading the candidate. Editing and comparing stay in the browser. Use a controlled channel for the template and reviewed file.

On CI, run `npm run -s runtime -- pack-route orders.traffic.json orders.json ./candidate.oci`. An unchanged candidate with a verified baseline is refused. Record the new manifest digest as `NEW` in the authorized build event and stage the layout on the receiver using the [normal host procedure](runtimes.md). Keep the previous verified layout for rollback.

## 4. Review, observe and reverse

Run `npm run -s runtime -- inspect "$R" "$NEW"`. Compare the profile, current and candidate digests, path list, permissions and every weight. Create the release in VibeOne, repeat the live check, obtain independent approval and dispatch once. The receiver verifies active upstreams and reads both `X-VibeOne-Release` and `X-VibeOne-Route` through each served path. After the receipt, repeat the runtime and independent business checks. A different weight in any path blocks completion even when the digest is correct. Request a separately approved rollback to reverse the whole release. Check the reversed comparison and reconcile the receipt before starting new work.

The isolated Linux exercise passed all eight single- and multi-path cases across NGINX 1.26.3, Traefik 3.8.3, Caddy 2.11.9 and HAProxy 3.0.11. It exercised three paths per multi-path gateway, bare and nested URL matches, other hosts and lookalike names, header replacement, 5 blue and 15 green out of 20 primary requests after activation, 20 blue after rollback, duplicate handling and two authenticated receipts. These are lab observations on local HTTP listeners. Repeat tests on your actual ingress, operators, upstreams and load.

## 5. Diagnose a slow preview

A gateway candidate preview checks the active listener and both sets of selected upstreams in one pass. Each served prefix must return its own release and route markers, even if an upstream has the same address. Identical direct checks within this one preview share a GET. Separate previews, pre-dispatch checks, the last check before changing files and post-release observation always use fresh requests. The [verification design](../design/delivery/gateway-probe-budget.md) covers the request bounds.

- Allow the receiver to answer an authenticated gateway candidate request within 25 seconds. The workspace stops waiting at 27 seconds. Configure the trusted proxy with room for this interval and network overhead. Ordinary gateway reads have a 14-second receiver budget and the original 15-second client limit. These timings cover status verification, not the duration of an approved deployment.

- A driver runs up to 16 HTTP requests at once, including concurrent observation. Each upstream health path must return complete 2xx headers within 2.5 seconds. Check DNS, listener Host and route markers, selected upstream health, local manager availability, staged package integrity and the generated file. A changed policy needs a new review. Never remove a path or skip a check just to pass verification.

- A timeout or missing marker blocks the candidate. A 504 response omits upstream details. Correct the cause and select **核验变更** again. Check the verified path count and every proposed weight before submitting within ten minutes. The eligibility of the verified result is tied to the member, requirement revision, environment and selected artifact.

Run the [self-contained HTTP exercise](../../scripts/gateway-probe-lab.ts) from a repository checkout with dependencies installed. It creates only temporary loopback listeners and staged route data. It uses the workspace reader, a receiver with a separate read credential and simulated peers. It requires no installed gateway daemon.

```sh
node --experimental-strip-types scripts/gateway-probe-lab.ts
```

The six local checks passed. With eight paths and eight overlapping peers at 1.2 seconds each, 72 GETs took 6,062 ms. With disjoint sets at 2.3 seconds, 136 GETs took 20,776 ms. Both peaked at 16. Wrong markers and stalled peers failed closed, a disconnected client released pending work and a subsequent live read succeeded. Timings vary with host load. The separate isolated Linux test at `8306abf` also passed all eight real single- and multi-path release and rollback cases on NGINX, Traefik, Caddy and HAProxy.
