# Monitor named Kubernetes resources

[简体中文](kubernetes-objects.zh-CN.md) · [Design](../design/delivery/kubernetes-objects.md) · [Connections](connections.md) · [Deployment delivery](kubernetes.md) · [Operations](operations.md)

Use `kubeobject` to observe one StatefulSet, DaemonSet, Job or PersistentVolumeClaim (PVC) by exact identity. Keep `kubernetes` for the existing Deployment reader and optional signed image deployment. A read-only observation can block rollout acceptance. It cannot change a workload, run a Job, provision storage or establish application health. Include a separate HTTP business check.

## 1. Review a complete plan offline

In **集成与插件 → 配置接入 → 为新项目配置**, enter `FLEET`, import the [example plan](../../deploy/examples/kubernetes-objects.connections.json) and select **核对方案**. Verify ten additions. They comprise one HTTP endpoint, four named resources, three schedules, a dependency relationship and one manual rehearsal environment. Four operator credential references are required. This review contacts no cluster.

To inspect the same plan locally, install dependencies in the delivery module root (`delivery/`) first and use a new private instance directory. This creates an owner credential. Expect five destinations, four missing private files and no configuration errors. Stop before activation and replace all sample origins, object names and UIDs in a private copy.

```sh
D=.vibeone/fleet-review
F=deploy/examples/kubernetes-objects.connections.json
npm run -s instance:init -- --project FLEET --dir "$D" --name Fleet --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## 2. Bind a single object

As administrator, open **基础设施 → Kubernetes 对象**. Enter a stable resource ID, display name, environment and owner. Choose the kind, a canonical HTTPS API origin such as `https://cluster.example:6443`, namespace, object name and Kubernetes [UID](https://kubernetes.io/docs/concepts/overview/working-with-objects/names/#uids) from `metadata.uid`. The resource ID belongs to VibeOne. The namespace, name and UID belong to Kubernetes. The origin accepts an optional trailing slash. Paths, parameters, fragments, embedded credentials, selectors, arbitrary kinds and commands are rejected.

For a Job, set the completion window to 1–10080 minutes, default 60. The form removes this field when you switch to another kind. In a project file the same resource uses a structured `target` and numeric `maxAgeMinutes`. For StatefulSet, DaemonSet and PVC use the corresponding `kind` and omit `maxAgeMinutes`.

```json
{
  "id": "orders-verify",
  "type": "kubeobject",
  "name": "Orders verification",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://cluster.example:6443",
  "bearer": "ORDERS_JOB_READ",
  "target": {
    "kind": "Job",
    "namespace": "shop",
    "name": "orders-verify",
    "uid": "a2f26148-cce0-4d24-8c69-959a6736b6ef",
    "maxAgeMinutes": 45
  }
}
```

Create a dedicated namespaced Role and RoleBinding using the [named reader example](../../deploy/examples/monitoring/objects-reader.json). Retain only required rules. Give each account `get` on a single `resourceNames` entry in its namespace. No `list`, `watch`, cluster discovery, Pod logs, Secrets, exec, port forwarding or write permission is needed. A Kubernetes read can return the full object including Pod templates. Protect tokens and omit confidential literal environment variables in workloads.

| Object and API group | Namespaced resource | Healthy result |
| --- | --- | --- |
| StatefulSet `apps/v1` | `statefulsets` | Observed generation equals current generation, desired count positive, all replicas ready, available, current and updated, current and update revisions equal. A partial partition fails this complete-rollout check. |
| DaemonSet `apps/v1` | `daemonsets` | Current generation, positive desired count, all target nodes scheduled, updated, ready and available, no unavailable or misscheduled instances. |
| Job `batch/v1` | `jobs` | Terminal `Complete=True`, enough successes, valid start and completion times, no suspension, failure condition, active, terminating or uncounted work. A previous retry can still lead to a completed Job. |
| PersistentVolumeClaim core `v1` | `persistentvolumeclaims` | `Bound`, assigned volume, requested access modes present, reported capacity covers both request and allocation, no pending resize or attribute update. |

Capacity uses exact positive whole bytes within signed 64-bit limits. Supported forms include plain bytes, `Ki`–`Ei`, decimal `k`–`E` and bounded exponent forms, for example `1Gi`, `1024Mi` or `1e9`. Unrecognized or fractional-byte values are unknown. Binding and capacity alone give no evidence of free space, data integrity, backups or restore readiness.

## 3. Activate and check

Follow [host activation and rollback](connections.md). Check `destinations`, `previousDestinations` and `policies` for the exact `GET` path, kind, UID and Job window. Keep plans, review output and activation history private. Store only the token value in the matching private file under `$D/secrets`. Supply approved private trust roots via `NODE_EXTRA_CA_CERTS` before service startup and keep TLS verification enabled. This trust setting affects the full process. The workspace loads tokens at startup. Coordinate rotation and restart before token expiry. Restrict network egress to approved destinations.

From **资源目录**, filter **Kubernetes 对象** or search for `PVC`, `PersistentVolumeClaim`, `Job`, `StatefulSet` or `DaemonSet`. Operators, reviewers, developers and administrators can select **立即检查**. The equivalent `POST /api/projects/FLEET/probes/orders-verify` accepts no query and an empty body or `{}`. One authenticated HTTPS `GET` reads the exact bound path with a seven-second timeout, a 2 MiB JSON limit and redirects disabled. The reader requires HTTP 200, a valid `Date` within five minutes, no positive cache age, matching identity and a nonempty `resourceVersion`. Keep clocks synchronized.

Known failures such as an incomplete rollout, failed or expired Job or lost volume are unhealthy. Stale controller generation, UID mismatch, deletion, authorization errors, missing evidence, unknown conditions, timeout or invalid responses return unknown. Neither result passes a gate. For an object recreated under the same name, verify the replacement then review and activate the new UID. Historical observations cannot be reused.

## 4. Schedule and gate acceptance

Add **定时巡检** by resource ID. The example samples the three long-running resources every minute, opens an incident after three consecutive unhealthy or unknown readings and resolves after two consecutive healthy readings. **巡检详情** shows up to 24 samples. A completed Job is a single result. Monitor it only if expiry itself is actionable. Choose an interval shorter than the completion window and account for the configured failure streak.

Add the required resource IDs alongside an independent application check in `environments[].checks`. A managed runtime still needs independent business evidence. Schedules and dependency links do not add gates. After the deployment receipt, manually check every required resource. Recheck after related incidents recover. The observation must match the attempt and configuration and be no more than ten minutes old. Promotion and closure also recalculate the Job expiry. Archived proofs contain the resource revision digest and typed aggregates, excluding the cluster origin, bound name, UID, workload details and tokens.

**Plan a new Job for each release.** Prepare a [suspended Job](https://kubernetes.io/docs/concepts/workloads/controllers/job/#suspending-a-job) externally, bind its UID before approving a release and resume it through the authorized pipeline after dispatch. Its reported start time must be strictly later than dispatch. Allow for second-level timestamps. Keep the completed Job until acceptance. A prior success, scheduled sample, suspended Job or expired result cannot prove this attempt. If the window passes, follow the approved recovery process and replan with a new UID. The reader never discovers CronJob children or resumes a Job.

## 5. Repeat the isolated K3s exercise

Run only on an empty Linux K3s host with `local-path` storage and the local administrator context. Require a new `vo-object-lab` namespace. Preload the trusted image `localhost/vo-lab:busybox` containing a static `/bin/busybox` with `sleep` and `true`. The [fixture](../../deploy/examples/monitoring/objects-lab.json) uses `imagePullPolicy: Never`, non-root Pods without automatic token mounts and a disposable 64 MiB volume claim. Its service containers exit after two hours. Use a fresh directory and the same account for all private files.

```sh
set -eu
umask 077
D=$(mktemp -d)
kubectl create namespace vo-object-lab
kubectl -n vo-object-lab create -f deploy/examples/monitoring/objects-reader.json -f deploy/examples/monitoring/objects-lab.json
kubectl -n vo-object-lab rollout status statefulset/vo-orders --timeout=120s
kubectl -n vo-object-lab rollout status daemonset/vo-collector --timeout=120s
kubectl -n vo-object-lab wait --for=condition=complete job/vo-verify --timeout=120s
for item in statefulset/vo-orders daemonset/vo-collector job/vo-verify pvc/vo-data
do
  kubectl -n vo-object-lab get "$item" -o jsonpath='{.metadata.uid}' >"$D/${item#*/}.uid"
done
kubectl -n vo-object-lab create token vo-reader --duration=10m >"$D/token"
NODE_EXTRA_CA_CERTS=/var/lib/rancher/k3s/server/tls/server-ca.crt \
  node --experimental-strip-types scripts/kubeobject-lab.ts "$D"
```

The [lab script](../../scripts/kubeobject-lab.ts) reads only `https://127.0.0.1:6443` using the local CA and a short-lived reader bound to four exact names. The isolated arm64 K3s v1.36.1+k3s1 run returned four `PASS` lines. Each verified a healthy read, rejected a mismatched UID, detected a denied token and skipped other names and namespaces before any request. For a separate signed image exercise, see [Deployment rollback](k3s-deployment-lab.md). After confirming that this exercise created the namespace, retire the token, dispose of the private files and remove only the test namespace.

```sh
kubectl delete namespace vo-object-lab
```
