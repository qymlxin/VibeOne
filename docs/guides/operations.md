# Deploy, observe and recover VibeOne

[简体中文](operations.zh-CN.md) · [Setup](install.md) · [Compose and Helm planner](installer.md) · [Connections](integration.md) · [Continuity design](../design/delivery/operations.md)

## Deployment assumptions

Use one web service process per company data volume. SQLite uses WAL. Use a local filesystem or an exclusive block volume with reliable locking. Avoid shared network filesystems and multiple writable replicas. Plan for downtime during upgrades. Separate tenants by instance, credentials, storage, backups and worker hosts. Maintain infrastructure-level access logging, encryption, data retention and an independent copy of important events. Application audit history is editable by a database administrator.

Expose only HTTPS at the site root through a reverse proxy. Preserve the external Host (including a custom port) and Origin, restrict direct backend access, disable caching of private responses and avoid logging cookies, authorization headers, OIDC callback queries and webhook bodies. Configure a separate egress policy for trusted endpoints and protect internal HTTP probes. Check `/healthz` for liveness and `/readyz` for a database read. These checks tell you nothing about external integration status.

## Linux host

Follow [systemd or PM2 installation](host-install.md) to serve the workspace on the loopback interface. Keep the host instance and the [deployment receivers](runtimes.md) under separate accounts.

## Compose

Create and verify the [instance](install.md) first. The [service image](../../Dockerfile) serves the built UI and API. Coding workers run separately. The [Compose file](../../compose.yaml) mounts read-only configuration and credentials plus a writable database directory. Run these commands as a non-root user with access to the files. The default host binding is loopback only.

```sh
export VIBEONE_INSTANCE="$PWD/.vibeone/company"
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
export VIBEONE_ORIGIN=https://delivery.example
docker compose config --quiet
docker compose up --build -d
curl -fsS http://127.0.0.1:4318/readyz
```

Replace the public origin first, or unset it for loopback access. `VIBEONE_HOST_PORT` changes the host port. Use a separate Compose project name and distinct port, origin and directory for each instance on a shared host. Never mount an SDK key or the Docker socket in this container.

For an isolated installation test after `npm ci`, run `bash scripts/test-container.sh` and `bash scripts/test-compose.sh` as a non-root user with a local Linux container engine and Docker Compose v2 or newer. The latter builds a temporary service, creates a test requirement over loopback, replaces the container and reads the same requirement. It removes its test project, image tag and temporary credentials at exit.

## Kubernetes

With `kubectl` installed, run `npm run verify:kubernetes` to render the base and check it offline. Keep `enableServiceLinks: false` and the explicit numeric `VIBEONE_PORT`. The [Service environment](https://kubernetes.io/docs/tutorials/services/connect-applications-service/) can otherwise override the application port with a URL. Forward the external Host on application requests, including when testing the internal Service.

Prepare an isolated namespace, an identity authorized to manage these resources, a CSI driver supporting `ReadWriteOncePod` and a private registry. Review the [Kustomize base](../../deploy/kubernetes). It requests a 20 GiB volume, one replica, `Recreate`, an internal Service on port 80, no service-account token and a read-only root filesystem. Build and publish an immutable image through your approved pipeline. Replace the placeholder image before applying. The following creates local manifests and reads from the private instance directory. Protect any rendered secrets and never commit them.

```sh
umask 077
export INSTANCE="$PWD/.vibeone/company"
export IMAGE='registry.example/app@sha256:REPLACE_WITH_APPROVED_DIGEST'
mkdir "$INSTANCE/manifests"
cp deploy/kubernetes/{data,service,kustomization}.yaml "$INSTANCE/manifests/"
kubectl set image --local -f deploy/kubernetes/server.yaml "server=$IMAGE" -o yaml > "$INSTANCE/manifests/server.yaml"
kubectl kustomize "$INSTANCE/manifests" > "$INSTANCE/server.yaml"
kubectl create configmap vibeone-settings --dry-run=client -o yaml \
  --from-literal=origin=https://delivery.example \
  --from-file=project.json="$INSTANCE/project.json" > "$INSTANCE/settings.yaml"
kubectl create secret generic vibeone-credentials --dry-run=client -o yaml \
  --from-file="$INSTANCE/secrets/" > "$INSTANCE/credentials.yaml"
```

Check the rendered resources before applying the settings, credentials and server to the intended namespace. Prefer a secret manager over keeping the credentials manifest. Configure the ingress and TLS separately. Ensure UID/GID 1000 can access mounts. Provision egress and private CAs for approved systems. Restart after secret rotation. Do not install [the optional probe Role](../../deploy/examples/monitoring/role.yaml) on the workspace by default.

Before accepting a storage class, use an isolated staging namespace. Check that the claim binds as `RWOP`, the server becomes ready and a test record survives a Pod replacement. A second test Pod requesting the same claim must remain unschedulable while the first is active. Delete that Pod before testing replacement. Do this only on disposable data.

The ARM64 K3s 1.36.1 trial used the [CSI hostpath sample](https://github.com/kubernetes-csi/csi-driver-host-path) and the unmodified base. The request for 20 GiB bound with `ReadWriteOncePod`. Scheduling the second Pod failed as expected, and a newly created Pod read the same requirement through the Service. This checks locking and restart behavior in the lab. Measure actual capacity, durability and recovery separately on the target storage.

## Connect operational resources

Use `resources` in the [example project](../../deploy/examples/project.json). Choose stable IDs, owners and environments. Set `environments[].checks` to resources from that environment. Assign one project/environment identity per physical target and let the external pipeline serialize any changes originating outside VibeOne. Checks run on demand or on a configured schedule. Users cannot enter arbitrary commands, SQL or request URLs. A service probe that cannot parse a trustworthy result cannot pass observation.

| Type | What is checked |
| --- | --- |
| `http` | Connectivity accepts 2xx. Production also requires an explicit [business response rule](business-checks.md) with HTTP 200 and an exact match. Redirects are disabled. |
| `tls` | [Gateway TLS policy](domain-health.md). Verify one hostname on 443 and its remaining lifetime. The default minimum is 30 full days. |
| `dns` | [Approved records](domain-health.md). Require an exact A, AAAA or CNAME answer set through the configured resolver. |
| `node` | [Linux host capacity](node-capacity.md). Check a 5% memory minimum or opt into exact mount, writable, disk and inode checks with separate minima. |
| `runtime` | [Authenticated release status](runtimes.md). Check the active policy fingerprint, digest, traffic allocation and service health. |
| `kubeobject` | Read a [named StatefulSet, DaemonSet, Job or PVC](kubernetes-objects.md) using one HTTPS origin, UID and get-only token. |
| `kubernetes` | GET one named Deployment. Generation, desired, total, updated, ready and available replica counts must agree, with a positive desired count. |
| `postgres` | Verified TLS connection, read-only session and fixed `SELECT 1 AS health`. Provide a restricted database login. |
| `mysql` | Verified TLS, port 3306 by default. Login with no table privileges and run a fixed `SELECT 1 AS health`. |
| `redis` | Verified TLS, port 6379 by default. Named ACL identity with only `+ping`. No keys or client metadata needed. |
| `search` | Elasticsearch or OpenSearch `/_cluster/health` with a monitoring credential. Require green by default. Set `minimum` to `yellow` only if missing replicas are acceptable. |
| `tempo` | Tempo TraceQL `/api/search` with optional tenant. Default to zero error traces in 15 minutes. A passing result requires a positive job count and all search jobs complete. |
| `prometheus` | Instant query on recent scalars or vectors, or [continuous verification](prometheus-window.md) of raw samples, coverage and series count after deployment. Apply `gte` to the minimum or `lte` to the maximum. |
| `loki` | Count matches from a stream query in a configured window, up to `maxLines + 1`. No raw log lines are saved. |

In **Connections**, choose infrastructure. For resources that require credentials, assign a separate one on the deployment host. TLS and DNS checks require none. Use named MySQL and Redis users, DNS matching the certificate and TLS 1.2 or newer. Install the internal CA as a trusted root or mount its public PEM file read-only and set `NODE_EXTRA_CA_CERTS` before starting the service. Do not supply a private key or disable certificate verification. The database read has a five-second deadline.

For search, set `scheme` to `ApiKey` for an encoded Elasticsearch API key or `Bearer` for a compatible gateway. The `bearer` field holds only the secret reference for both. For Tempo, give the read token access to only the configured tenant. Enforce that restriction on the gateway as well. Keep queries free of sensitive values, including in downloaded plans. `windowMinutes` spans 1–1440 minutes and `maxTraces` allows 0–99 matches. Fetch at most one more trace than the limit. An incomplete query cannot pass. Include a separate business probe since sampling and ingestion delays can hide failures.

For reproducible local tests run as an unprivileged user with a new scratch directory. `npm run verify:databases` uses MySQL 8.0.42, Redis 8.10.3 with TLS support and OpenSSL on PATH. It initializes a temporary database, checks passwords and mismatched certificates, and stops both services. On Linux with Tempo 3.1.2 on PATH run `npm run verify:tempo` for synthetic OTLP errors and tenant checks. Use `npm run verify:search -- /path/to/disposable/opensearch` with an unpacked [OpenSearch Core](https://opensearch.org/downloads/) 3.10.1 archive without plugins. The test binds to loopback and changes the replica count of a temporary empty index. For [Elasticsearch 9.6.0](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/install-elasticsearch-from-archive-on-linux-macos), use a separate stock Linux archive with `npm run verify:search -- /path/to/disposable/elasticsearch --elastic`. This also tests rejection of an invalid API key and issuance of a temporary monitor-only key. See [probe design](../design/delivery/data-services.md).

## Monitoring and on-call response

- For Prometheus scrape `GET /api/metrics/SHOP` with a bearer `metricsKey`. [Sample scrape file](../../deploy/examples/monitoring/prometheus.yml) and [example alert rule](../../deploy/examples/monitoring/orders.rules.yml) use reserved domains. Replace them and merge only the relevant jobs with existing configuration. Gauges count requirements, intake, worker availability, runs, incident severity, subscription delivery states, deployment attempts and resource health. They contain no customer text or user IDs. Alert on persistent `vibeone_pending_dispatches{state="uncertain"}` and investigate the actual pipeline before acting.

- Monitor [incident response and UTC corrective deadlines](response-metrics.md) with the same project scrape. Route these optional workload alerts exclusively to an independent external on-call receiver. Keep them out of the incident intake described below.

- Merge the `vibeone-shop` child route and receiver from the [Alertmanager example](../../deploy/examples/monitoring/alertmanager.yml) into your routing tree. Its sample root drops unmatched alerts. Keep the existing root and escalation rules. Send [v4 groups](../../deploy/examples/alert.json) to `/api/hooks/SHOP/alerts` with the dedicated `alertKey`. Keep `send_resolved` enabled. Use small groups with at most 100 alerts and below 512 KiB. Route every project to its own URL and key. VibeOne uses the authenticated path for project isolation.

- Add labels `vibeone_environment`, `vibeone_resource` and, when known, `vibeone_requirement`. Unknown IDs are left unlinked. Inspect unlinked alerts and link the affected requirement manually. An unresolved occurrence that matches the requirement, environment or check blocks closure. The same fingerprint and `startsAt` correlate firing and recovery. An operator may acknowledge the issue or create a follow-up. Only a matching authenticated recovery clears it. If it was missed, reconcile against the source and replay the genuine resolved notification. Re-run every check after recovery.

- For a local integration test, install `prometheus`, `promtool`, `alertmanager` and `amtool` on PATH. `npm run verify:monitoring` starts temporary loopback services with private test credentials, simulates an outage and verifies recovery. It uses the same example configuration with temporary local targets. To test the fixed PostgreSQL probe use `bash scripts/test-postgres.sh` with PostgreSQL tools and OpenSSL as an unprivileged account.

- To run `npm run verify:resources` on Linux, put [node_exporter](https://github.com/prometheus/node_exporter) and [Loki](https://grafana.com/docs/loki/latest/reference/loki-http-api/) on PATH. Tested on ARM64 with versions 1.11.1 and 3.7.2. The exercise launches temporary loopback services, reads memory metrics, writes a synthetic error to the temporary log store and checks two thresholds. It verifies that raw lines stay out of responses, probe records and audit notes, and both stopped services produce unknown results. No company configuration is used.

## Back up and recover

For Kubernetes volumes use the [signed claim backup, rehearsal and cutover guide](claim-recovery.md). The commands below apply on a trusted host.

Use the SQLite backup API through the commands below on the volume-owning host. Use a unique destination each time. Protect snapshot directories with encryption, access control and your retention policy. The manifest and SHA-256 checksum help detect damage. Keep and authenticate the trusted manifest separately. The snapshot includes private messages and code evidence. Back up secrets, configuration, source repositories and worker checkouts separately.

```sh
npm run backup -- --from .vibeone/company/data --to .vibeone/snapshots/first
npm run restore -- --from .vibeone/snapshots/first --to .vibeone/recovered/data
```

1. Pause ingress and workers. Restore only a trusted snapshot into a new directory. Preserve the original. The tool checks integrity, records a recovery event, interrupts active jobs, clears leases, holds pending subscriptions and marks pending pipeline attempts uncertain.

2. Review the high-water mark and held counts. Reconcile upstream messages, pipeline attempt IDs, active incidents, subscriptions and worker checkout trees against changes since the backup. Review old attempts before sending receipts or retrying failed deliveries. Never run two active instances against the same customer integrations.

3. After stopping the old service, point `VIBEONE_DATA_DIR` or the volume mount at the verified recovery directory, use the matching configuration and credentials, and start exactly one process. Confirm readiness, project membership, the latest timeline and a test check before restoring traffic. `--instance` always reads the named directory’s `data/`.

## Continuous resource monitoring

In **接入配置 → 基础设施 → 定时巡检**, reference an existing resource or add one in the same plan. Set the interval, severity and consecutive trigger and recovery thresholds. No extra credential is needed. Review and activate the plan on the host. To configure directly, put this rule in the project's `monitors` array. The `id` must be unique within the array and equal the resource ID.

```json
{"id":"orders-ready","interval":60,"failures":3,"recoveries":2,"severity":"warning"}
```

The service checks up to twelve targets concurrently, without overlapping a manual check for the same resource. Select 30, 60, 300, 900 or 3600 seconds and 1–10 samples for either threshold. Both `unknown` and `unhealthy` count toward opening one incident. Only healthy samples advance recovery. Time gaps longer than two intervals reset the count. Preview and release observation still need explicit checks. Active incidents block delivery confirmation.

Use the resource directory to inspect the previous 24 results, time and latency. The `vibeone_resource_monitors{state=...}` gauge counts `healthy`, `unhealthy`, `unknown`, `waiting`, `paused` and `late` rules. Late means the next due time passed by one interval. Check service availability and capacity when this persists. Subscribe to `incident` events for state changes. Avoid duplicating the same alert in Alertmanager and this monitor.

Operators can pause for 15, 30, 60, 120 or 480 minutes with a reason. Pauses retain active incidents. After restoring a backup, review each previously registered monitor and explicitly resume it. Changing or retiring a rule may leave an earlier incident detached. Verify actual recovery before manually resolving it. [Details](../design/delivery/monitor.md).

## Resource dependencies and release impact

Under connection settings → infrastructure, add a resource dependency with an existing consumer and the IDs of its direct dependencies. For example, `gateway` uses `orders-api`, which uses `db` and `cache`. Register two rows and activate the reviewed plan on the host. The equivalent optional project property is `"dependencies":[{"id":"gateway","dependsOn":["orders-api"]},{"id":"orders-api","dependsOn":["db","cache"]}]`. No credentials or endpoint details belong in this list. Remove or update references when removing resources. Each consumer has up to 50 direct dependencies. A project can declare up to 500 consumers.

Open Resources → Resource dependencies. Select `db` to see its direct users and possibly affected release environments. Follow a path back to a required check, see all direct and indirect consumers with owners, jump to an active requirement or monitor incident, or return to manual checks. Browser history preserves the selected resource. Paths follow explicit links, including cross-environment shared services. Cycles terminate at the first visit. Each environment appears once with one shortest path. This view cannot approve a release or diagnose a cause. Keep actual required checks in the correct deployment environment. See [design](../design/delivery/topology.md).

## Signed backups and rehearsal

Use a trusted host and a separate directory on an encrypted volume with enough capacity for a private database copy, migration and journal. Prepare an unencrypted Ed25519 private PEM (PKCS#8, owner-only 0600) in controlled storage for the backup process. Give the recovery operator the independently pinned public PEM (SPKI). Keep both outside the backup directory. Neither key is required by the running web service. Record the returned `sha256`, creation time, expected signing key and last event in a separate protected inventory. Use the saved 64 lowercase hex characters in place of `SAVED_HASH`.

```sh
npm run backup -- --from /srv/team/data --to /vault/team-001 --sign-key /private/snapshot.pem
npm run backup:verify -- --from /vault/team-001 --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH --scratch /private/staging
npm run backup:drill -- --from /vault/team-001 --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH --scratch /private/staging
# Only for an authorized recovery
npm run restore -- --from /vault/team-001 --to /srv/recovered --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH
```

Keep only `delivery.sqlite`, `manifest.json` and the detached `manifest.sig` as independent regular files in the snapshot. Verification checks the signature, hashes, SQLite integrity, foreign keys, schema and audit position. A drill also runs the normal migration and hold checks, without starting the web service or contacting external systems. Both use a new temporary copy and remove it when the command exits normally. Without `--scratch` they use the OS temporary directory. Inspect private leftovers after a process or disk failure. For an older unsigned backup, first establish provenance separately, then omit `--verify-key`. Always supply it for new signed backups to reject signature removal. A signature does not encrypt the backup or establish freshness.

In `recovered.held`, `deliveries` includes interrupted feedback attempts, also shown as `feedback`. `credentials` counts project invitation accounts whose login or invitation was revoked. Reconcile external changes, release attempts, monitor holds and delivery results before resuming. Reissue invitations deliberately. Record the actual restore duration, last event and data loss window separately. `elapsedMs` covers the local check only. See [recovery checks](../design/delivery/backup-check.md).

## Test the 0.2.0 upgrade

Use the source from the verified original distribution. Confirm its release identity and checksums independently before extracting it to a separate, clean location. From that location install its server dependencies with `npm ci --workspace=@vibeone/server --ignore-scripts`. From the new source with its own dependencies, run the following check on a disposable host. The previous source executes with your account permissions. Never supply an untrusted checkout.

```sh
npm run verify:upgrade -- --previous /trusted/0.2.0/VibeOne
```

The original 0.2.0 package at `f592aa0` produced schema 4, six configured members, nine requirements, 17 business records, 117 audit events and one completed delivery archive. The in-place upgrade to schema 6 (including queue index backfill) and restore from its unsigned snapshot retained identical prior business rows, counters and audit entries. Both exercised authenticated archive reads, denied anonymous access, a new invitation, restart, and refusal by the old service. This small fixture gives no customer outage estimate.

For production, rehearse with an approved copy of the current backup and matching private configuration. Record the recovery point, pause intake and workers, reconcile active deployments, stop the only writer and take a final verified backup. Start exactly one new instance. Review readiness, memberships, external endpoints and a known archive before reopening traffic. If rollback is necessary, stop the new writer, preserve its state, and restore the previous snapshot into a new directory with the matching old release. Reconcile writes made since the snapshot and any external effects before reconnecting.

## Size a single-writer deployment

Run `npm run verify:load` in a clean checkout with installed dependencies on the intended hardware class and a private local temporary directory. It starts a new loopback server in a separate Node worker, with generated lab keys, a file-backed SQLite database, representative synthetic stage records, and no external integrations. It never targets the installed instance. Allowed seed size is 100 to 25,000, clients 1 to 64, cycles 1 to 32 and total client cycles up to 240. Optional `--p95-ms` fails if the aggregate 95th percentile exceeds the supplied value.

```sh
npm run verify:load -- --size 5000 --clients 16 --cycles 4
npm run verify:load -- --size 20000 --clients 32 --cycles 6
```

Each client waits for each response before sending the next request. A cycle exercises workspace, active and personal lists, review and release queues, search, iteration backlog, detail, a comment, CloudEvents intake and replay of both writes. A warm-up cycle precedes the timed work. The summary counts include its two unique writes. Check request counts, latency distributions by operation, event loop delay and final database integrity. Use multiple runs. The test excludes network distance, TLS termination, vendor calls, large attachments, background jobs, sustained open-loop traffic and independent operator sign-off.

On Apple M4 ARM64, macOS, Node 22.22 and SQLite 3.50.4 the 5,000-record case at `73a7d6e` took 434.02 ms p95. With the queue changes at `f579534` three repetitions of 704 requests each took 21.29–22.51 ms p95, at 1,168–1,209 requests/s. Each persisted 65 comments and 65 tickets once. The test database grew from 24.74 MB to 28.04 MB. One 20,000-record case with 32 clients and 2,112 requests took 108.09 ms p95 with a 1,136 ms maximum and 193 writes per type. See [workload and limitations](../design/delivery/load.md). Do not treat these machine-specific results as a capacity guarantee.

### Check the first workspace request separately

Use the post-0.3.1 load tool from the reviewed checkout for the following options. The source bundled with the original 0.3.1 installation package supports the basic workload above. Keep the service code and lockfile fixed for both runs. Repeat in both orders. `direct` is the original default with a single warm-up client. `pooled` also checks `/healthz` in parallel and verifies that each timed opening call used a different pre-established socket.

```sh
npm run verify:load -- --size 20000 --clients 32 --cycles 6 --start direct
npm run verify:load -- --size 20000 --clients 32 --cycles 6 --start pooled
```

Compare `workspace.openingMs` with `workspace.subsequentMs` for client wait including response decoding. One cycle yields `null` for subsequent requests. `workspace.preparationMs` is the separate pool setup cost. `server.connectionSinceStartMs` measures the times of new HTTP connection events relative to the start signal. It is `null` when there were no new connections. `server.workspaceRequestToFinishMs` covers request recognition through response finish, excluding any earlier wait and delivery to the client. Do not subtract percentiles or drop the direct scenario.

Use `--opening-p95-ms`, `--subsequent-p95-ms` and `--p95-ms` to enforce separately agreed limits in whole milliseconds from 1 to 60,000. Subsequent requests require two or more cycles. The tool prints the measured JSON and fails if any supplied limit is exceeded. These two tests do not warm or modify a real enterprise gateway.

### Exercise the installed proxy binaries over loopback TLS

The checkout also supports `--gateway nginx` and `--gateway traefik`. Use a disposable machine with trusted executables on `PATH` and OpenSSL supporting `-addext`. Review [host HTTPS setup](host-proxy.md) and use an unprivileged account. Start with the proxy checks. Replace `loopback` with `nginx` or `traefik` to check just the installed option.

```sh
VIBEONE_HOST_PROXY_LAB=loopback node --experimental-strip-types --test \
  tests/host-proxy.test.ts tests/load-lab.test.ts
npm run verify:load -- --gateway nginx --start direct --size 5000 --clients 16 --cycles 4
npm run verify:load -- --gateway traefik --start direct --size 5000 --clients 16 --cycles 4
```

Run the same workload with `--start pooled`. Each run uses its own test site and ephemeral certificate, verifies the service name, and binds to local unprivileged ports. It invokes the selected binary, leaving the machine’s active site configuration untouched. The NGINX test uses one worker. `gateway` is `null` on the plain HTTP control. Check the version, the first and subsequent distributions, agent pool preparation and the separate count of service connection events. A pooled client reuses connections up to the proxy. The proxy may open its own upstream connections. Do not apply one product’s settings or results to another gateway or version.

The `seconds` field includes only the timed requests. `shutdownAndVerificationMs` starts after the last response and includes releasing the clients, stopping the temporary proxy, closing the service and checking the reopened database. Initial data creation, gateway startup, warm-up and cleanup of temporary directories are outside both measurements. Check the process exit status and `integrity` before using the report.
