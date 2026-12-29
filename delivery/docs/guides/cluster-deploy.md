# Distributed deployment

[简体中文](cluster-deploy.zh-CN.md) · [Architecture](../adr/0003-distributed-delivery.md) · [Delivery semantics](../design/delivery/cluster-integrations.md)

## Design

Run two independently scalable pools per company. Go API replicas serve the React client, Rust WebAssembly and HTTP requests. The load balancer preserves the original Host including the port. Any healthy replica can resume a session stored in PostgreSQL. Separate Go workers sign and send project events. Only a worker gets subscription keys. Only an API receives member and intake keys. Both use the same project policy. Keep the old SQLite installation on separate storage and a different origin.

| Process          |             Replicas | Limit per replica      | Database pool |
| ---------------- | -------------------: | ---------------------- | ------------: |
| API              |                    2 | 64 concurrent requests |            12 |
| Worker           |                    2 | 4 active deliveries    |             4 |
| Schema migration | 1 job before rollout | No incoming requests   |             2 |

At steady state reserve 32 application database connections. A rolling update with one extra replica of each kind needs 48. Budget 50 including the migration and leave room for operators, monitoring and draining pods. Confirm actual PostgreSQL limits and TLS with the database owner. A single database is a shared failure point. The local Compose example uses one PostgreSQL volume. An enterprise cluster should provide a managed primary endpoint, restore drills and its own failover policy.

The [Docker build context](https://docs.docker.com/build/concepts/context/) includes only source and dependency files needed by the image. Use [cross-compilation](https://docs.docker.com/build/building/multi-platform/) for the Go binary and the builder's own architecture for Node and Rust. The production container runs without root, language toolchains or a shell. Keep the image digest identical for migration, both APIs and both workers.

Use [Compose dependency conditions](https://docs.docker.com/compose/how-tos/startup-order/) for database health, schema migration, permission grants and API readiness. Publish only a loopback NGINX port. The [upstream resolver](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve) refreshes API addresses as containers change. In Kubernetes, apply the migration separately. The [readiness probe](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/) checks database access and schema version. Liveness checks the process so an unavailable database removes pods from routing without a restart loop. Bound [rollout concurrency](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#max-surge) and grant no Kubernetes API access to application pods.

## Acceptance

Use an empty, isolated test database. Check the cluster manifest, connection budgets, the static entry page and WebAssembly content type, authenticated requests across replicas, signed event delivery and graceful worker shutdown. Verify that an existing browser session survives taking one API out of rotation. Run the actual TLS and backup recovery tests in a controlled enterprise environment before directing user traffic to a new cluster.

## Local two-replica evaluation

Start at the delivery module root (`delivery/`) with a local Docker Engine, BuildKit, Compose v2, OpenSSL and Python 3.10+. The sample assumes an empty Compose project named `vibeone-trial`. Choose another name for an existing installation. Use a new key file outside the checkout, retain it with the volume and keep it out of shell history and logs. In particular, rendering a full Compose configuration expands secret values.

```sh
docker build -f deploy/cluster/Dockerfile -t vibeone-cluster:local .
python3 -I deploy/cluster/verify.py
keys="$HOME/.vibeone-trial.env"
sh deploy/cluster/new-env.sh "$keys"
vibeone_cluster_trial() { docker compose -p vibeone-trial --env-file "$keys" -f deploy/cluster/compose.yaml "$@"; }
vibeone_cluster_trial config --quiet
vibeone_cluster_trial up -d --no-build
vibeone_cluster_trial ps -a
curl -fsS http://localhost:8090/readyz
```

The verification script uses the same image in an independent, randomly named Compose project on a free loopback port. It stops and restarts each temporary API in turn, checks database role permissions, session continuation, command and intake replay, revocation and both sample App lifecycles, and removes its own containers and volume. It rejects a sample with outbound subscriptions. It never attaches to an existing project.

Open [the evaluation workspace](http://localhost:8090/). Use a value from the private file for the intended role. The [project policy](../../deploy/cluster/project.json) maps `VO_PM_KEY`, `VO_DEV_KEY`, `VO_REVIEW_KEY`, `VO_OPS_KEY` and `VO_ADMIN_KEY` to product, development, review, operations and administration. Reserve `VO_INTAKE_KEY` for the CloudEvents endpoint. Workers wait when subscriptions are empty. To enable an approved endpoint, add its ID, URL, event groups and secret reference under `subscriptions` in the policy and give only workers that environment variable. Recreate both process pools after configuration changes. See the [delivery rules](../design/delivery/cluster-integrations.md).

The sample separates the schema owner, API and worker with [initial roles](../../deploy/cluster/bootstrap.sql) and [post-migration grants](../../deploy/cluster/grants.sql). Bootstrap runs once on an empty volume. Editing the environment file alone cannot rotate an existing PostgreSQL role. The local network uses plaintext database connections. Keep this setup isolated. Use managed secrets and authenticated TLS in enterprise environments.

Stage an operator-reviewed [App](../design/delivery/cluster-catalog.md) as a separate administrative action. The operator job uses the migration identity. The example package directory must be readable by container user 65532 and contain only its two approved files. Review every module before staging because the served code is public. The project administrator explicitly enables it through the App catalog.

The optional `plugins` build target exports the allowlisted example packages separately. The runtime image contains no App packages. Choose an empty output directory, check both manifest and source and stage only approved packages.

```sh
packages=$(mktemp -d)
docker build -f deploy/cluster/Dockerfile --target plugins --output "type=local,dest=$packages" .
vibeone_cluster_trial run --rm --no-deps -v "$packages/delivery-checks:/package:ro" migrate stage /package
```

Use `vibeone_cluster_trial down` to stop the exercise while retaining the database. Restart with the same project name and key file. To increase capacity temporarily, use `vibeone_cluster_trial up -d --no-build --scale api=3 --scale worker=3` after checking connection limits. A single Docker host provides process redundancy only.

The [read-only review assistant](../design/delivery/cluster-review-assist.md) is off by default. Go workers handle event delivery. Enabling the assistant requires a separate restricted host running the official Codex SDK or Claude Agent SDK in the Node.js reviewer. That host alone keeps model credentials and uses a project-specific token to contact the Go API. The application image excludes Node.js, model credentials, worktrees and the reviewer. Exporting the review App alone does not activate jobs.

## Upgrades and rollback

Schedule a maintenance window for version changes. API readiness and worker startup require the database migration version to match the binary's expected version exactly. Stop new writes, drain requests, stop both old pools and take a recoverable backup. Apply migrations and grants, start all replicas on the new version and verify API readiness, sessions and event delivery before resuming traffic. An older image may fail to start after migration. Check version compatibility and reconcile deliveries and writes before rollback. Rolling update limits control replica counts and provide no guarantee of uninterrupted upgrades.

Browsers can fetch a page and its assets from different replicas across a cutover. Before switching traffic, publish both releases' hashed `/assets/` files, including JavaScript, CSS, fonts and Rust WebAssembly, on the same origin. Keep them through the rollback window. Blue-green routing also works if old assets remain available at their original paths. Revalidate the HTML entry point. Check asset paths and MIME types against both releases before and after switching so already open pages can finish loading.

## Kubernetes rollout

Use a dedicated namespace, PostgreSQL database, schema owner and application roles. Provide three separate Secrets through your deployment system. Each contains a `VIBEONE_DATABASE_URL` for its own login with certificate verification enabled. Mount the appropriate CA bundle if your PostgreSQL endpoint uses a private CA.

| Secret            | Contents beyond its database URL                                                              |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `vibeone-migrate` | None                                                                                          |
| `vibeone-api`     | The five member keys and intake key from the policy. Add the GitHub key only when configured. |
| `vibeone-worker`  | Only approved event signing keys, if any                                                      |

1. Copy [the deployment directory](../../deploy/cluster/) to a private deployment workspace. Replace `registry.example.org/vibeone:review` in all three Kubernetes workloads with the same approved image digest. Replace `https://vibeone.example.org` with the exact public origin without a trailing slash. Update the project policy and provision the named Secrets before applying resources.
2. Check the active Kubernetes context and namespace. Run the [migration Job](../../deploy/cluster/kubernetes/migrate.yaml) with `kubectl create -f kubernetes/migrate.yaml -o name` in the copy. Wait for that returned Job with `kubectl wait --for=condition=complete --timeout=300s JOB_NAME`. Apply `grants.sql` through the schema owner, adapting the role names to the approved database policy. Stop on any failure.
3. Render with `kubectl kustomize .`. Review the generated policy ConfigMap, Service, disruption budget and two Deployments. Apply with `kubectl apply -k .` after review and inspect both rollout statuses. The worker has no HTTP port. Verify delivery through worker restarts, pending age and failed rows in `vo_outbox`. Restart affected workloads after changing Secrets.
4. Expose `vibeone-api:4318` through an approved TLS ingress. Preserve Host and Origin, bound aggregate request rates, restrict network access and keep PostgreSQL private. Confirm the current schema and replay behavior on both replicas. Roll back only to a compatible image and reconcile writes before restoring a database backup.
