# Deliver a pinned application image

[简体中文](kubernetes.zh-CN.md) · [Pipeline protocol](integration.md) · [Design](../design/delivery/kubernetes.md) · [Deploy VibeOne itself](operations.md) · [Isolated K3s exercise](k3s-deployment-lab.md) · [Read-only objects](kubernetes-objects.md)

The optional receiver changes one existing Deployment through the Kubernetes API. Use it for an application that has no other deployment controller managing its image. If GitOps already owns the target, keep its existing pipeline. Remove `image` from the sample resource for a generic webhook, or implement the [binding check](../../packages/plugin-sdk/README.md) in your pipeline.

## 1. Isolate the two identities

- In the workspace use a dedicated [read Role](../../deploy/examples/monitoring/role.yaml). Set `quality`, the checked Kubernetes resource, its read token and the signed environment in the [project example](../../deploy/examples/project.json). The optional `image` object contains the Deployment UID, container name and untagged repository with an explicit registry. Use the actual namespace, deployment name and UID. One image binding per environment. Check `quality.package` against the OCI package in the CI report.

- On a separate trusted host run the receiver with its own private directory per destination. The [receiver Role](../../deploy/examples/deployer/role.yaml) allows `get` and `patch` on a single Deployment. Adapt the name and namespace before binding this to a dedicated service account. Consider [Kubernetes RBAC limitations](https://kubernetes.io/docs/concepts/security/rbac-good-practices/). A compromised patch credential could alter the Pod template. Require admission policy, image provenance, restricted service accounts and outbound network controls. Keep cluster write credentials away from coding workers and the web service.

## 2. Configure and check privately

In a dedicated copy of the release on the receiver host, run the following as an unprivileged user. Use an unused directory. Keep `data/` on a persistent local filesystem with one writer. Back up the journal as sensitive operational data.

```sh
npm ci --workspace=@vibeone/deployer --omit=dev --ignore-scripts
umask 077
R="$PWD/.vibeone/orders-live"
mkdir -p "$R/secrets"
cp -n deploy/examples/deployer/config.json "$R/config.json"
```

Edit the [receiver settings](../../deploy/examples/deployer/config.json). Use the HTTPS origins of the cluster API and workspace with no trailing slash. Configure trust for any private CA, for example with `NODE_EXTRA_CA_CERTS` before starting Node. Keep certificate verification enabled. Match all six image fields to the project and the live object. The journal pins this identity and both origins. Resolve old attempts before switching to a different target and a fresh journal.

Mount these three distinct files through a secret manager. Values are read for each operation. Use at least 32 printable ASCII characters without whitespace. Prefer short-lived, automatically refreshed cluster tokens.

| File under `secrets/` | Contents |
|---|---|
| `DEPLOY_SIGN` | Exact signing key of this webhook environment. |
| `DEPLOY_RECEIPT` | The environment's separate receipt key. |
| `KUBE_TOKEN` | Bearer token for the scoped receiver service account. |

```sh
npm run deployer -- check "$R"
npm run deployer -- inspect "$R"
```

`check` parses files offline. `inspect` makes one authenticated GET and prints the current package URL, generation and available replicas if the live workload is ready and matches. It cannot verify write permissions. The current image must already use `registry.example/shop/orders@sha256:…` with the real repository and digest. Use a separate disposable target for commissioning.

## 3. Serve and observe

```sh
npm run deployer -- serve "$R"
```

`serve` starts the writer. Route only the approved environment URL through a trusted HTTPS reverse proxy to `http://127.0.0.1:4320/deploy`. Preserve request bytes and signing headers. `GET /readyz` checks the local receiver process. Leave its loopback port private. A signed request accepted with HTTP 202 is journaled. With a new valid request the receiver can change a real image.

For production, include a checked HTTP resource with an [expected business response](business-checks.md) outside the cluster API origin. Check the current resource in the workspace. In the release plan expand the reference and compare the approved build and UID. Select the recently checked digest or paste the current fallback as a SHA-256 digest, pinned reference or same-package URL. The receiver rejects an outdated fallback. A reviewer approves the version and an operator dispatches it. The receiver checks [conditional patch preconditions](https://kubernetes.io/docs/reference/using-api/api-concepts/), changes the selected image and sets `delivery.vibeone.io/attempt`. It verifies the resulting generation and replicas before reporting. Independently repeat all workspace checks and verify incident recovery before closing. Rollback requires its own approval and dispatch. A changed deployment blocks rollback until reconciled.

## 4. Recover an uncertain attempt

```sh
npm run deployer -- status "$R"
npm run deployer -- status "$R" "$ATTEMPT"
npm run deployer -- recover "$R" "$ATTEMPT"
```

Set `ATTEMPT` to the ID shown in the release timeline. Check the cluster audit trail and Deployment first. Stop the active receiver before recovery. `status` shows the one pending entry by default. `recover` may submit a receipt and change the business workflow. It never sends a mutation to the cluster.

| State | Recovery behavior |
|---|---|
| `accepted` | No change was begun. Report the interruption as a failure. |
| `applying`, `uncertain` | Re-read the target. Require the attempt annotation, UID, next generation, expected image and full readiness. A controller-confirmed progress deadline reports failure. Other ambiguous results remain held. |
| `receipt` | Repost the exact recorded result. |
| `settled` | No further action. |

Only after independently confirming the request never applied may an operator add `--verified-unchanged` to `recover`. The previous image and generation must be intact, the attempt marker absent and the old resourceVersion obsolete. This records a failed attempt. If the object no longer matches any verified state, suspend changes and use your incident procedure. Never erase a journal or forge success to clear the queue.
