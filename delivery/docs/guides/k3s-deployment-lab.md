# Verify a Deployment rollout and rollback on disposable K3s

[简体中文](k3s-deployment-lab.zh-CN.md) · [Design](../design/delivery/k3s-deployment-lab.md) · [Production receiver](kubernetes.md)

This opt-in test **writes a real Deployment twice**. Use an isolated Linux K3s host with no customer data, trusted local administrator access, Node.js 22.18+ and the checked-out VibeOne dependencies. Stop if the `vo-deployment-lab` namespace already exists or the private Service address `10.43.0.149` is unavailable. The API must be reachable at `https://127.0.0.1:6443` with a trusted issuer. Run all commands from the delivery module root (`delivery/`) on this host. Never run this procedure against a shared cluster.

## Prepare two offline images

Use two inert images built for the host architecture. Each must listen on 8080 as user 65532 on a read-only filesystem. `GET /` must return HTTP 200 and exactly `old` or `new` followed by a single newline. A minimal image layout uses a trusted static BusyBox binary with the `httpd` applet at `busybox` (mode 0555) and one `index.html` (mode 0444). Example Dockerfile for each build context follows.

```dockerfile
FROM scratch
COPY busybox /busybox
COPY index.html /www/index.html
USER 65532
ENTRYPOINT ["/busybox","httpd","-f","-p","8080","-h","/www"]
```

Import both images into K3s under the exact repository `127.0.0.1:5050/vo/orders` before the exercise. With a preconfigured private loopback registry, use `k3s crictl pull` on each full digest reference. Verify the runtime has both repository digests. Set `OLD` and `NEW` to those distinct `sha256:` digests with 64 lowercase hexadecimal digits each. The Pod uses `imagePullPolicy: Never`. The script accepts no image tag or alternative registry.

## Create disposable fixtures

Use the local K3s `kubectl` context only. Review the generated [manifest](../../scripts/k3s-deployment-fixture.ts) first. Creation uses a fresh namespace and no overwrite. The Pod cannot mount a service account token. The two service accounts have named `get` and named `get,patch` respectively. Kubernetes RBAC cannot limit patchable fields. [Production environments](kubernetes.md) need admission controls.

```sh
set -eu
umask 077
D=$(mktemp -d)
node --experimental-strip-types scripts/k3s-deployment-fixture.ts "$OLD" >"$D/resources.json"
cat "$D/resources.json"
```

```sh
kubectl create namespace vo-deployment-lab
kubectl -n vo-deployment-lab create -f "$D/resources.json"
kubectl -n vo-deployment-lab rollout status deployment/vo-orders --timeout=90s
kubectl -n vo-deployment-lab get deployment/vo-orders -o jsonpath='{.metadata.uid}' >"$D/vo-orders.uid"
for account in vo-reader vo-receiver
do
  kubectl -n vo-deployment-lab create token "$account" --duration=10m >"$D/$account.token"
done
```

## Run the signed receiver

Run the [exercise](../../scripts/k3s-deployment-lab.ts) once as the owner of the 0700 directory and 0600 files. Supply a readable copy of the K3s server CA as needed. The loopback receiver uses the production deployment driver and a new SQLite journal. The receipt service is a local test endpoint. Generated signing and receipt credentials stay in process memory.

```sh
NODE_EXTRA_CA_CERTS=/var/lib/rancher/k3s/server/tls/server-ca.crt \
  node --experimental-strip-types scripts/k3s-deployment-lab.ts --disposable "$D" "$OLD" "$NEW"
```

The isolated arm64 K3s v1.36.1+k3s1 run returned four `PASS` lines. The checks below made twenty independent HTTP requests that returned the expected contents in four groups of five.

1. The initial ready image and `old` responses matched the configured UID and digest.
2. Tampered bytes, mismatched UID, unpinned artifact and premature rollback were rejected. A stale fallback received one failure receipt. The observed generation and `old` responses remained unchanged.
3. Signed delivery advanced the observed generation by one, reached one ready replica and returned `new`.
4. Separately signed rollback restored `old` at the next generation. Repeated requests caused no extra change. Exactly two conditional patches and three receipts were observed.

An error stops the exercise. Inspect the live object and the private `journal.sqlite` before deciding how to dispose of the fixture. Never replay an ambiguous mutation. After checking the result and confirming the namespace was created by this run, remove just that namespace, retire the short-lived tokens and securely dispose of the private test directory. The run validates the receiver and local service path. Production admission policy, ingress, release approvals and network controls need separate acceptance.

```sh
kubectl delete namespace vo-deployment-lab
```
