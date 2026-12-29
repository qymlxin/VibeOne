# Serve an upstream application under a public prefix

[简体中文](gateway-prefix.zh-CN.md) · [Traffic editor](gateway-routes.md) · [Host configuration](runtimes.md) · [Design and source references](../design/delivery/gateway-prefix.md)

If users visit `/orders/42` and the application serves `/42`, enable **转发时移除前缀** for `/orders/`. If the application already serves `/orders/42`, keep the default. NGINX, Traefik, Caddy and HAProxy support both modes on the same managed listener.

## Choose a mode for each path

Open **接入配置 → 发布与网关 → 接入向导**. Select a gateway, set the private health path, host and route prefix. With `/healthz` and `/orders/`, the wizard shows `/orders/healthz` for the live gateway and `/healthz` for a stripped upstream. **添加路径** lets you choose a different mode and set of authorized upstreams for each path. Review every path, standby alias and percentage.

The [Traefik example](../../deploy/examples/runtime/prefix/config.json) strips `/orders/` and `/billing/` while keeping `/orders/admin/`. The longest complete path wins. Matching is case-sensitive. The gateway removes at most one prefix and preserves the query.

| Public request | Upstream request | `X-Forwarded-Prefix` |
|---|---|---|
| `/orders` or `/orders/` | `/` | `/orders` |
| `/orders?detail=1` | `/?detail=1` | `/orders` |
| `/orders/42?detail=1` | `/42?detail=1` | `/orders` |
| `/orders/orders/42` | `/orders/42` | `/orders` |
| `/orders/admin/42` | `/orders/admin/42` | Absent |
| `/billing/healthz` | `/healthz` | `/billing` |
| `/orders-old` | 404, no upstream | Absent |

For a single route, the private setting is `profile.stripPrefix`. For several routes, put `"stripPrefix": true` only on the affected `profile.paths` entries. Omit the field to preserve the path. `false`, stripping `/`, custom rewrites and a top-level option with multiple paths are rejected. Only an explicit root route catches other requests.

**Before exposing the service**, use a trusted ingress that terminates Transport Layer Security (TLS) in front of the loopback listener. Enforce authentication and access rules there. Reject ambiguous percent encodings, repeated separators, dot segments and backslashes before forwarding. Filter all client forwarding headers and aliases. Engines normalize URLs differently. Keep private services, control endpoints and release headers off the public interface. A route or header never establishes identity.

When any path opts in, the generated site clears client `X-Forwarded-Prefix` values and underscore aliases on all paths. On stripped routes it sets a single trusted value without the trailing slash. Configure the application to trust only its gateway and generate the right links, redirects, assets and cookie paths. Unchanged profiles retain legacy generated files, matching and header behavior.

## Verify the policy and package two revisions locally

From the delivery module root (`delivery/`) with dependencies installed, try the [editing template](../../deploy/examples/runtime/prefix/orders.traffic.json) with the [initial split](../../deploy/examples/runtime/multi/orders.json) and [candidate](../../deploy/examples/runtime/multi/candidate/orders.json). These commands create private Open Container Initiative (OCI) layouts for the versioned traffic files. They start no listener.

```sh
umask 077
P=deploy/examples/runtime/prefix
W=deploy/examples/runtime/multi
OUT=$(mktemp -d "${TMPDIR:-/tmp}/vo-gateways-example-XXXXXXXX")
npm run -s runtime -- target "$P"
npm run -s runtime -- pack-route "$P/orders.traffic.json" "$W/orders.json" "$OUT/initial.oci"
npm run -s runtime -- pack-route "$P/orders.traffic.json" "$W/candidate/orders.json" "$OUT/next.oci"
```

The first line below is the profile fingerprint, which identifies the approved private settings. The next two are the unchanged initial and candidate manifest digests from the [multi-path example](gateway-routes.md). The traffic package can change only weights on approved routes. A policy change requires its own reviewed host activation even when the digest matches. Keep the example output separate from live material.

```text
sha256:2ed4f80c6b9c60aa7d016f881c94da49ea793a54d1d9ca466ae71b04d0043853
sha256:8024dcdc8d17bdd8f5067ff51f060b7d5a54658837720c1b6cbcb3d4882733e0
sha256:1dde08a9f016352476f0ecf279b9b33408438463bcb4d36b281f31a479af9d78
```

## Activate or migrate a receiver

1. Upgrade the workspace, receiver and continuous integration (CI) tools together before opting in. For an existing target, reconcile pending releases and receipts first. Pause dispatch, stop the receiver, and back up the original policy, gateway file, release layouts, key versions, journal and connection history. Prepare a new private receiver directory and journal for the new binding. Only one receiver may control the listener.

2. Keep the wizard’s **config.json** on the receiver. Hand over only the template and weights to authorized editors and CI. Use **加入接入方案** for new destinations. For an existing target, update the affected entries individually. Follow the [reviewed connection procedure](connections.md) and compare the full output of `target`, including `profile`. Preserve required credential versions independently. Mount the new binding’s exact keys on the designated host.

3. Set `R` to the new receiver directory and `OLD` and `NEW` to independently verified active and candidate manifest digests. [Stage the layouts](runtimes.md) under the configured `profile.home`. Review the active digest's rendering in a new private directory away from any watched gateway directory. Never redirect over the live file. Stop on any failed check or command.

```sh
umask 077
REVIEW=$(mktemp -d "${TMPDIR:-/tmp}/vo-gateways-review-XXXXXXXX")
npm run -s runtime -- target "$R"
npm run -s runtime -- check "$R"
npm run -s runtime -- render "$R" "$OLD" > "$REVIEW/current-route"
```

4. Under change control, confirm the host, prefixes, allowed destinations and paths, then install and validate the reviewed site with the [native host procedure](runtimes.md). Reload or start that dedicated gateway. Check the active and candidate versions before reopening dispatch. Export a template only after the active digest matches.

```sh
npm run -s runtime -- inspect "$R"
npm run -s runtime -- inspect "$R" "$NEW"
npm run -s runtime -- traffic "$R" "$OLD" > "$REVIEW/orders.traffic.json"
```

Expect `healthy` to be true. Check the target profile and `stripPrefixes` on both versions. In this example the ordered list is `["/orders/", "/billing/"]`. Each stripped upstream must answer its relative health endpoint with HTTP 2xx and the approved prefix in the request header. The receiver checks the public path through the live listener with `X-VibeOne-Release` and `X-VibeOne-Route` on the response. For opted-in profiles the route marker includes a suffix derived from the path mapping. A mismatch can indicate an old configuration is still loaded. Stop and reconcile the active file, service, host and markers before proceeding.

## Change weights or revert

Start the verified receiver and workspace. Run the runtime and independent [business checks](business-checks.md). In **调整分流**, load the exported template, review the read-only path examples, change percentages and compare all routes. A mismatch with fresh host evidence blocks export. Recheck on the host if evidence is missing or old. CI must pin the approved template and target separately. The template alone grants no authority.

Use the [review and rollback procedure](gateway-routes.md). Check each mode beside the percentages, get independent approval, dispatch once, reconcile the receipt and refresh both checks. A release rollback restores weights across all paths within the same forwarding policy. To revert a policy, settle all pending work, identify the actual active digest, then restore the matching approved receiver, gateway file, keys and [workspace binding](connections.md) under change control. If weights changed, render and review the intended active digest again. Check the running listener and business path before resuming.

## Repeat the four-engine exercise

Use a disposable Linux host with the tools, user systemd session and HAProxy paths from the [runtime lab](runtimes.md). Use the two different example manifest digests above as `OLD` and `NEW` for this gateway-only command. The script validates the loopback arguments and creates its own bundles, temporary services and HTTP listeners. Keep the four engine IDs in the command to select only gateways.

```sh
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" nginx traefik caddy haproxy
```

All 16 cases passed on isolated Debian 13 with NGINX 1.26.3, Traefik 3.8.3, Caddy 2.11.9 and HAProxy 3.0.11. Each ran the original single and three-path setups, a stripped single route and a mixed three-path setup. The main route served 20 blue requests initially, 5 blue and 15 green after release and 20 blue after rollback. Checks included nested paths, query strings, header replacement, duplicate suppression and two authenticated receipts per case. Recheck your own TLS ingress, application redirects, access controls and production traffic separately.
