# Inspect named Kubernetes objects

## Scope and references

Keep the existing Deployment reader and optional signed image receiver intact. Add one read-only `kubeobject` resource per configured object. A [StatefulSet](https://kubernetes.io/docs/reference/kubernetes-api/apps/stateful-set-v1/) can back an ordered service, a [DaemonSet](https://kubernetes.io/docs/reference/kubernetes-api/apps/daemon-set-v1/) can collect telemetry, a [Job](https://kubernetes.io/docs/reference/kubernetes-api/batch/job-v1/) can validate a release and a [PersistentVolumeClaim (PVC)](https://kubernetes.io/docs/reference/kubernetes-api/core/persistent-volume-claim-v1/) reserves storage. Preserve the existing requirement for an independent business check on a managed runtime.

Review [kubectl rollout status](https://github.com/kubernetes/kubectl/blob/master/pkg/polymorphichelpers/rollout_status.go) and Argo's [StatefulSet](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_statefulset.go), [DaemonSet](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_daemonset.go), [Job](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_job.go) and [PVC health checks](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_pvc.go). This release gate specifically verifies a **complete** rollout across all required replicas or nodes. Partial partitions and unchanged old revisions may be intentional but cannot supply that evidence.

## Authorization and freshness

Require one exact HTTPS API origin, namespace, object kind, name, [UID](https://kubernetes.io/docs/concepts/overview/working-with-objects/names/#uids) and a deployment-host bearer token reference. Never accept an API path, query, service account credential, manifest or command from a check request. Limit [role-based access control (RBAC)](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources) to `get` and one explicit `resourceNames` entry per rule. No discovery, list, watch, Pod logs, Secrets, exec, port forwarding or mutation. Recreating the same name needs a new binding.

Build one API path from a closed table. Read the [most recent version](https://kubernetes.io/docs/reference/using-api/api-concepts/#resource-versions) with a single authenticated GET, no `resourceVersion` parameter, no redirect, a seven-second deadline and a bounded JSON body. Require HTTP 200, a fresh response, exact API group and version, kind, namespace, name, UID and a nonempty resource version. An API failure, stale response or controller generation, missing identity, deletion, unsupported state, malformed or partial data is unknown. Known negative conditions are unhealthy. Neither passes a gate. Summaries never expose identifiers, paths, upstream messages, tokens, pod templates or volume names.

## Health and release decisions

- For `StatefulSet`, require a current observed generation, a positive desired count, equal total, ready, available, current and updated replicas, and matching current and update revisions. For `DaemonSet`, require the current generation, a positive target node count, all scheduled, updated, ready and available, and zero unavailable or misscheduled nodes.

- For `Job`, require a [terminal Complete condition](https://kubernetes.io/docs/concepts/workloads/controllers/job/#terminal-job-conditions), complete success count, no suspension, failure condition, active, terminating or uncounted work, and plausible start and completion timestamps. A scheduled run checks `maxAgeMinutes` (1–10080, default 60). Recalculate the window at release, and require a Job started for this attempt. For this use case prepare a suspended named Job, bind its UID and resume externally after dispatch. Retain completed Jobs for the observation window. No CronJob discovery.

- For `PersistentVolumeClaim`, require Bound, a volume binding, the requested access modes and sufficient reported capacity. Compare recognized [Kubernetes quantities](https://kubernetes.io/docs/reference/kubernetes-api/definitions/quantity-resource/) exactly. Reject unresolved resize or modification, loss and unknown conditions. A bound volume does not establish free space or verify data integrity.

- Apply the existing manual and scheduled check permissions, incident thresholds, ten-minute post-receipt window, recovery checks and target revision. Retain the resource configuration digest and typed aggregate proof for successful checks. A scheduled sample cannot substitute for the deployment attempt's manual observation.

## Interface and acceptance

Add a searchable **Kubernetes 对象** card in **基础设施**. Keep the four resource identity fields followed by the object selector, HTTPS origin, namespace, object name, UID and a Job-only completion window. Show the single-object read permission and credential handoff beside the form. Editing a different kind removes hidden policy values. Use the specific kind in inventory, search, dependency context, monitor details and observation results. Preserve the existing loading, empty, retry, error and keyboard states. Validate a disconnected prototype at desktop and 320 px in both themes before updating the application.

Use opt-in, isolated K3s with a separate namespace and an offline BusyBox image for a local acceptance exercise. The administrator creates disposable resources separately. The test process receives a short-lived named-reader token, trust root and expected UIDs, performs fixed reads against the local API, and cannot deploy or change cluster state. Check complete, failed and stale states, permission denial, replacement, incident recovery and redacted evidence in focused tests.

### Expiry in the resource list

When a healthy manual result expires, replace its green status with the existing amber **已过期** badge at the next workspace refresh. Keep the timestamp, provide a recheck instruction above the monitor and leave historical statuses unchanged. Display the actual UTC completion time in Job summaries to keep archived observations accurate. Check long timestamps and keyboard focus in the narrow layout.
