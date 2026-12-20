# An approved image on a single Kubernetes Deployment

## Scope and prior art

[Flux image automation](https://github.com/fluxcd/image-automation-controller) updates desired state in Git. [Argo Rollouts](https://github.com/argoproj/argo-rollouts) manages progressive delivery. Keep existing GitOps deployments under their existing controllers. Offer a separate opt-in receiver for a team that manages a single Deployment directly. One receiver handles one project, environment, cluster, namespace, Deployment UID and container. It runs independently of the workspace and coding workers. Never give either of those a write credential.

Use the standard [Deployment API](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/), [immutable image digests](https://kubernetes.io/docs/concepts/containers/images/) and [conditional JSON Patch](https://kubernetes.io/docs/reference/using-api/api-concepts/). Limit the service account to `get` and `patch` on the [named Deployment](https://kubernetes.io/docs/reference/access-authn-authz/rbac/). RBAC cannot restrict patchable fields. Require independent admission policy, workload identity restrictions, image provenance and controlled egress before granting this permission in a company cluster. No commands, kubeconfig discovery, arbitrary API paths or downloaded manifests.

## Plan and independent observation

An optional `image` mapping on exactly one checked Kubernetes resource binds the container and fully qualified repository to the project's CI package. Require the signed webhook channel, approved build and a different digest of the same package as fallback. Derive registry references from a fixed repository and digest. Freeze this mapping with the plan. Include it in signed dispatch and expose only these intended identifiers. Omit it entirely on other targets.

The workspace uses a separate read credential. A ready replica count cannot prove the intended image is running. Reject a paused Deployment, missing container, tag, wrong repository or mismatch with the active attempt's approved digest. Preserve only checked digest, generation, object identity and a short status. A scoped read before planning can supply the current digest. The receiver always checks again immediately before mutation.

## Prototype and acceptance

Use `#image-delivery` in the existing prototype. In the plan dialog keep the fixed artifact, add a concise namespace, workload and container row and an expandable immutable reference. Show the fallback field and a manual option to use a recent healthy inspected version. Invalid, missing or identical digests prevent submission and give an accessible reason. Use full references for sign-off and dispatch. A status row demonstrates ready replicas with an unexpected image. Preserve the existing generic form for other environments. Test both themes, keyboard, narrow viewports, missing observations and digest changes before implementation.

## Receiver and recovery

Verify the raw signed CloudEvent using the plugin SDK. Match every target field to offline configuration. Persist a unique attempt and input in a private SQLite journal before acknowledging it. Return the same acceptance for a duplicate, reject conflicts and serialize all changes. Use explicit HTTPS origins, private file credentials and a loopback listener behind a trusted reverse proxy. Configure the signing and receipt secrets independently of the scoped Kubernetes credential. Log only bounded status and identifiers.

Read the current object, confirm its UID and fallback. Persist intent before one PATCH testing the current UID, resourceVersion, container and image. Change only that container's image and a trace annotation. Verify the returned generation, attempt, exact image, desired replicas and full readiness on subsequent reads. For rollback require a new signed request, a journaled deployment of the same release and an unchanged matching live target. Never select a tag or roll back autonomously.

Report a verified result with an independent receipt token. A rejected change before it took effect is a failure. An ambiguous response, crash during mutation or unexpected drift requires read-only reconciliation. Never replay a PATCH automatically. Persist a definitive receipt before transmission and permit retries of its exact contents. Test duplicates, tampering, changed UID, stale fallback, concurrent writes, ambiguous transport, receipt recovery and rollback in isolation. Use only disposable test images and infrastructure for the live trial.

## Commissioning a receiver

Keep the CLI's `check` command offline. Add a separate `inspect` action with exactly one authenticated GET against the configured Deployment. Report the current package URL, observed generation and available replica count only when the UID, container, pinned repository and health match. Fail on drift or missing readiness. This read cannot establish write permission. Use the existing release prototype as the operator-facing preview of the same digest.

On a disposable ARM64 K3s 1.36.1 server we used a separate receiver, two independent service accounts and two inert images of `registry.k8s.io/pause`. Three synthetic tickets reached the review and acceptance gates with test CI reports. The first returned to development through separately approved rollback. The next two closed with independent digest checks and frozen evidence. All four mutations settled and the original digest was restored. No third-party workspace or business workload was involved.
