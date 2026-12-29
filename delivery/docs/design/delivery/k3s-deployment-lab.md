# Exercise the Deployment receiver on disposable K3s

## Existing behavior and evidence

Reuse the [Deployment receiver](kubernetes.md), signed CloudEvents, conditional Kubernetes patch, journal and receipt protocol. The existing image release screen already presents the target, approved digest, fallback and rollback. This is an administrator-only acceptance exercise in a separate process. It changes no screen, visual state, application contract or production driver, so the existing prototype and release UI remain in use.

Review the [Deployment completion conditions](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#complete-deployment), [image pull policies](https://kubernetes.io/docs/concepts/containers/images/#image-pull-policy), [JSON Patch preconditions](https://kubernetes.io/docs/reference/using-api/api-concepts/#http-patch-using-json-patch) and the open-source kubectl implementations of [set image](https://github.com/kubernetes/kubectl/blob/master/pkg/cmd/set/set_image.go) and [rollout status](https://github.com/kubernetes/kubectl/blob/master/pkg/polymorphichelpers/rollout_status.go). Independently test [readiness probes](https://kubernetes.io/docs/concepts/workloads/pods/probes/) and a [ClusterIP service](https://kubernetes.io/docs/concepts/services-networking/service/) by checking the response for each revision.

## Isolation

The administrator first prepares an empty `vo-deployment-lab` namespace on a disposable Linux K3s host. Allow just `vo-orders` and one `api` container running an offline pinned `127.0.0.1:5050/vo/orders` image. Require two distinct input digests and a lab marker. No shell, image pull, Pod token, external listener or customer endpoint. Use the local CA for `https://127.0.0.1:6443`. Keep `10.43.0.149:8080` exclusive to the test Service. If the namespace or Service IP is taken, stop before creation.

Give a reader `get` and a separate receiver `get` and `patch`, each restricted by [resourceNames](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources). Require the exact UID and separate short-lived private credentials. Kubernetes RBAC restricts the object and verb. The existing driver enforces the image field, annotation and optimistic concurrency. Production operators still need admission control. Store the journal in a fresh private directory. Bind both the receiver and receipt endpoint to loopback only.

## Pass conditions

- Verify the initial ready digest and old response. A modified body, wrong UID and invalid rollback must be refused before a cluster write. A stale fallback must produce a negative receipt without a mutation.

- Submit two identical signed deliveries for the new image, verify one settled change, one success receipt and the next observed generation. Verify multiple independent new responses. Submit a separate signed rollback of the same release and verify the original digest and responses. Check exact PATCH and receipt counts. A duplicate cannot repeat a mutation.

- Stop on drift, missing receipts, mismatched generation or an ambiguous response. Never automatically replay a write. A disposable cluster administrator can inspect the private journal and remove only the lab namespace after verification.
