# Deploy services and change traffic

[简体中文](runtimes.zh-CN.md) · [Receiver wizard](connections.md) · [Design](../design/delivery/runtimes.md) · [Receiver examples](../../deploy/examples/runtime/) · [Kubernetes](kubernetes.md) · [Multi-path traffic](gateway-routes.md) · [Container reconciliation](container-reconciliation.md)

## Prepare one destination

Choose one local Linux controller for each managed environment. Existing GitOps and release pipelines can continue to use [signed webhooks](integration.md). Use a dedicated, trusted OS account and host for the receiver. Treat access to the Docker daemon as root-equivalent. Separate the workspace, AI worker and deployed application credentials. Never run the receiver in an AI checkout. Keep the application away from signing keys, the journal, staged files and the service manager. A PM2 daemon or user unit sharing the receiver UID is suitable only for mutually trusted workloads. For stronger separation run the workload in an isolated container or behind a separate trusted controller.

```sh
npm ci --workspace=@vibeone/deployer --omit=dev --ignore-scripts
umask 077
R="$PWD/.vibeone/orders-canary"
mkdir -p "$R/secrets"
cp -n deploy/examples/runtime/docker.json "$R/config.json"
npm run -s runtime -- target "$R"
```

Start from the corresponding JSON example. Choose real paths, service names, ports, a project, an environment, the CI package and the exact workspace HTTPS origin. The status probe always uses a fixed local HTTP port. Use a trusted PATH. Adapt the owning directory and the input files before exporting `target`. This command emits the public policy binding and reads no keys. A different profile requires a new approval and a fresh dedicated journal once previous operations are settled. Back up the original journal. Avoid multiple controllers for the same service.

Mount separate files `secrets/DEPLOY_SIGN`, `secrets/DEPLOY_RECEIPT` and `secrets/RUNTIME_READ` inside `$R`. Use independent high-entropy values of at least 32 printable non-space ASCII characters. Map them to the environment signing key, receipt key and the corresponding resource bearer. The workspace uses a webhook environment and a `runtime` resource with exactly the output of `target`. The [example](../../deploy/examples/project.json) also requires an independent HTTP business probe. For production, configure the [expected business response](business-checks.md). Keep credentials in files. Use a trusted HTTPS proxy for `/deploy` and `/status`, preserve the request bytes, query and authorization, disable caching and restrict clients. Never expose `/readyz` or the daemon socket publicly.

## Container targets

Pre-stage both repository digests with a trusted image supply chain. Use the same CI artifact ID convention as [Kubernetes](kubernetes.md), for example `pkg:oci/orders@sha256%3A` followed by the 64 hex characters. Set `OLD` and `NEW` to full `sha256:…` digests. Never use a mutable tag as approval evidence.

- **Docker or rootless Podman**. Use `npm run -s runtime -- render "$R" "$OLD"` to obtain the JSON argument list for a new dedicated container. Review and provision it locally, then start the named container. The receiver verifies its label, port, digest and lack of mounts. Plan a brief interruption. It creates a candidate, stops and renames the old instance to `<name>-vo-previous`, then activates the new one. Only the prior stopped managed spare may be removed on a later switch. Reserve the suffixes `-vo-next` and `-vo-previous`. Never use this mode with persistent data.

- **Docker Compose**. Pin the SHA-256 of the reviewed standalone base file including its final newline in `checksum`. Use one existing replica of the selected service. Keep other files, paths, networks and environment controlled by the operator. Create the first managed override with the command below, using a new output path. Always supply both files, the same project name and `--env-file /dev/null`. Deployment sets only the chosen image, with builds, pulls and dependency changes disabled.

```sh
npm run -s runtime -- render "$R" "$OLD" > /srv/shop/orders.version.yaml
docker compose --env-file /dev/null --project-name shop \
  -f /srv/shop/compose.yaml -f /srv/shop/orders.version.yaml \
  up -d --no-deps --no-build --pull never --wait orders
```

- **Docker Swarm**. Pre-provision a replicated service with service label `io.vibeone.managed=orders`, replace `orders` with its name, and bind the 25-character service ID. Configure rollout policy on the manager. Ensure each eligible node can access the approved digest. The receiver checks the local copy, updates the image and waits for every desired replica to be running that digest and the local probe to pass.

## Process and gateway bundles

Build a clean, self-contained output folder in CI. Use an [OCI image layout](https://github.com/opencontainers/image-spec/blob/main/image-layout.md) with a VibeOne release artifact and one descriptor per file. At most 8192 files and 1 GiB in total. Package a compiled distribution without symlinks, special files, secret files or credentials. Deliver the resulting layout through the trusted artifact channel. CI must report the **manifest digest** printed by `pack`. Use `stage` on the destination, passing the independently verified digest. Prepare both the prior and candidate releases.

```sh
npm run -s runtime -- pack ./release-output ./orders.oci
npm run -s runtime -- stage ./orders.oci /srv/shop "$NEW"
npm run -s runtime -- check "$R"
```

- **PM2 and systemd**. Under `profile.home`, create the initial relative symlink `current → releases/<64 hex characters>` using the prior release. A trusted stable launcher should load `current` at process startup. Emit `X-VibeOne-Release: sha256:…` on the health endpoint from the resolved startup directory. Do not recompute the marker by following the link on each request. Pre-register the app with PM2 under its exact name or create a user unit `<name>.service`. The receiver atomically switches the link and calls `pm2 reload <name>` or `systemctl --user restart <name>.service`.

- **NGINX and Traefik**. Include [routes/orders.json](../../deploy/examples/runtime/routes/orders.json) as `routes/<name>.json` in each release. Choose 1–8 different locally authorized upstreams. Positive integer percentages must sum to 100. `host`, `prefix` and upstream addresses are bound locally. Prepare the first file using `render` before starting the gateway. The [NGINX example](../../deploy/examples/runtime/nginx.conf) includes a single generated file. Pin the actual root configuration checksum. The [Traefik example](../../deploy/examples/runtime/traefik.yaml) watches a directory. Keep the parent directory visible during atomic replacement. Use dedicated writable directories and locally trusted HTTP peers behind your TLS edge. Allow the health path at the prefix, for example `/orders/healthz`. The receiver checks the file, every selected peer and the real route with its Host header and response marker. Small traffic samples can deviate from the configured weights.

### Supervisor

Follow the same `current` link and health header convention as PM2. Use a trusted, unprivileged user. Keep the home directory under that user, disallow group or public writes, and limit the absolute path to 80 characters. Create `supervisor.sock` there with mode 0700. Adjust [the server example](../../deploy/examples/runtime/supervisord.conf) to start your trusted launcher. The [controller configuration](../../deploy/examples/runtime/supervisorctl.conf) accepts only the two illustrated lines with your actual socket path. Enter the controller file path and its SHA-256 in the wizard or [profile](../../deploy/examples/runtime/supervisor.json). Define one program without groups, automatic naming or multiple processes. Verify `supervisorctl -c /srv/shop/supervisorctl.conf status orders`. A release restarts only `orders`. Plan for interruption.

### Caddy and HAProxy

Use the same versioned route file as NGINX. Keep the generated site separate from public TLS and administrator configuration. Place it behind your trusted ingress on the same host. Configure ingress timeouts, access policy, TLS and forwarded-header rules there. Provision the two verified versions first. For initial setup, replace the destination with the absolute `profile.file` path and review the output before starting the service. Never redirect into an existing live file.

```sh
npm run -s runtime -- render "$R" "$OLD" > ./initial-route
```

- [Caddy](../../deploy/examples/runtime/caddy.json) uses an independent `.caddyfile` or `Caddyfile`. Launch with `caddy run --config /srv/edge/orders.caddyfile --adapter caddyfile`. Use a private home as for Supervisor. The `caddy-admin.sock` belongs to this gateway only. The receiver verifies the weighted round-robin module before preview, then validates and reloads using that socket. Tested Caddy 2.11.9. The stock 2.6.2 binary in the lab lacked the module. Check `caddy list-modules` for `http.reverse_proxy.selection_policies.weighted_round_robin` and run `caddy validate --config ./initial-route --adapter caddyfile`.

- [HAProxy](../../deploy/examples/runtime/haproxy.json) requires its own `.cfg`. Install the [sample user unit](../../deploy/examples/runtime/orders-haproxy.service) as `~/.config/systemd/user/orders.service`, adjusting paths and name. Run `systemctl --user daemon-reload` and `systemctl --user enable --now orders.service`. Confirm that `systemctl --user show --value --property=CanReload orders.service` returns `yes`. The receiver checks the file before requesting a unit reload. Tested HAProxy 3.0.11. Check the draft with `haproxy -c -f ./initial-route`.

For a pre-existing generated NGINX route with a non-root prefix, reconcile pending attempts and pause the receiver before upgrading. Render the current digest to a separate file. Review the explicit unmatched-path 404, install the file under change control, run the NGINX configuration check, reload, and confirm host, prefix and live marker with `inspect` before reopening approvals. Retain the old file until verified.

### Multiple paths on one gateway

[Set up and revise path-specific traffic](gateway-routes.md) on NGINX, Traefik, Caddy and HAProxy. Each multi-path listener uses a static allowlist for each of 2–8 path prefixes. The browser can export candidate weights from a local editing template. CI can package this one route file with `pack-route`. Existing single-prefix profiles and files remain compatible. For applications that serve the root path under a public prefix, [choose how the gateway forwards each request](gateway-prefix.md).

## Run and reconcile

```sh
npm run -s runtime -- inspect "$R" "$NEW"
npm run runtime -- serve "$R"
```

The receiver listens on loopback. The operator creates a release plan in the workspace, selects the environment and verifies the change. The latest successful check is bound to that member and requirement revision for ten minutes. Review the before and after versions, weights and policy fingerprint. Dispatch once after independent approval. A 202 response is durable acceptance only. Check the subsequent receipt, re-run the live version and business probes and resolve linked incidents before closure. A rollback has its own independent review. Retain previous releases until that window closes.

```sh
npm run runtime -- status "$R"
npm run runtime -- recover "$R" "$ATTEMPT"
```

Stop the receiver before recovery. Use the attempt ID in the release timeline. `recover` observes the actual identity or resends a recorded receipt. It never repeats a write to the managed service. For a known failed activation check the receipt and request rollback. For an interrupted switch compare the journal, live engine, ports, files, labels and active processes before any intervention. If the original version and identity are intact and no operation is pending, `--verified-unchanged` records a failed attempt. Escalate ambiguous states. Never delete the journal to unlock a target.

For a missing name or interrupted container switch, use the [Docker and Podman reconciliation procedure](container-reconciliation.md). Only the host administrator can authorize a fixed pre-start restoration. The delivery page exposes read-only instructions.

### Confirm a restored Compose service before submission

Use this exception only when local `status` reports `compose.phase` as `replacing`. Stop the receiver and other writers. Keep the journal and WAL, the original and current files, and the independent engine events. Confirm the approved project, service, previous digest, exact container ID and start time. Make sure no command is pending. Enter the independently checked digest in `PREVIOUS_DIGEST`. The first two commands below are read-only.

Compare the rendered bytes with the protected original. Restore only the approved override through the host’s reviewed file procedure. Preserve the base file and the running service. Check the original image locally, verify `inspect` returns the old healthy version, then issue the explicit local confirmation. Do not paste this block as a batch.

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
npm run -s runtime -- render "$R" "$PREVIOUS_DIGEST"
npm run -s runtime -- inspect "$R"
npm run -s runtime -- recover "$R" "$ATTEMPT" --verified-unchanged
npm run -s runtime -- status "$R" "$ATTEMPT"
```

Expect a **failed** attempt with an unchanged service. A pending receipt can be retried with plain `recover`. The receiver checks the same service twice around the image inspection, sends no Compose command to change the service and does not modify the file during recovery. A different ID, start time, base file identity, image, labels, invalid override or failed readiness leaves the attempt unresolved. With `submitting`, a replacement override is insufficient proof. With `preparing` or an older journal, the original combined identity must still match.

### Interrupted Compose update with incomplete evidence

An [override file](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/) can already contain the candidate digest when the receiver stops before `docker compose up`. The original container may still answer health checks. Treat the result as uncertain until the controller and journal agree. Stop the receiver, suspend other deployment jobs, and retain a protected copy of the journal with its WAL, base configuration and override. Record the files' identities before moving or editing anything. Run these local observations from the original receiver installation.

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
npm run -s runtime -- inspect "$R"
```

Compare the attempt, Compose project and service, running container ID, image digest and health with the reviewed plan and the daemon's activity. `inspect` can fail when the override and running image differ. Older journals bind the prior container ID together with the override's file identity. Recreating the previous file byte for byte changes its identity, so even a successful health check can leave `recover --verified-unchanged` unable to confirm the original state.

If the journal lacks independent evidence of the original container and whether an update was submitted, keep the attempt open for incident review. Do not rerun `up`, apply the standalone container procedure, alter the journal or report a successful rollback to clear the queue. If the approved candidate did activate, use the standard recovery procedure after independent verification. Keep raw daemon output, credentials and private paths out of shared tickets.

## Repeat the Linux acceptance exercise

Only use a disposable Linux VM. Prepare Docker with Compose, a single-node Swarm, rootless Podman, PM2, a systemd user session, Supervisor, NGINX, Traefik, Caddy and HAProxy on PATH. The test HAProxy unit expects `/usr/sbin/haproxy` and `/usr/bin/kill`. Run a temporary registry on `127.0.0.1:5050` using an isolated network. Install static BusyBox with `httpd`. From a clean fixture directory build [lab.Dockerfile](../../deploy/examples/runtime/lab.Dockerfile) with the static binary named `busybox` and an `index.html` containing `old` for the first image, `new` for the second. Publish to the loopback registry and pre-pull both digests in both engines. Never send these test images to an external registry.

```sh
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW"
```

Append one or more engine IDs to run a subset. Each selected gateway runs four cases covering the original single and three-path profiles, single prefix removal and mixed forwarding. The script creates real resources and temporary listeners. It checks forged and duplicate requests, the active digest and HTTP responses, a 25/75 split over 20 requests for each gateway, rejection of other hosts and paths, rollback and two authenticated receipts per target. The callback service is local. This verifies one Linux host. Multi-node placement, TLS ingress, production load and real provider permissions require separate checks.
