# Prepare a company deployment with Compose, Helm or a Linux service

[简体中文](installer.zh-CN.md) · [Instance and identity](install.md) · [Release package](pilot.md) · [Backup and recovery](operations.md) · [Design](../design/delivery/installer.md)

Use a verified `install.html` offline or select **集成与插件 → 安装 VibeOne** as an administrator. The planner downloads settings on this device. It never connects to the destination. Enter object names only. Keep both downloads and your actual instance outside the checkout and verified package. Return or refresh discards the draft.

1. Use the [instance wizard](install.md) for the team and review policy. Initialize the private instance **once** and run `instance:check`. Preserve `project.json`, `secrets/` and the database together using the approved backup process. Never run a development server on the real directory.

2. Choose a dedicated lower-case hostname, such as `desk.corp.test` in an isolated network, and an instance name such as `shop`. For an internationalized name enter the approved ASCII form, such as `xn--fiqs8s.test`. The installer verifies that the URL parser returns that same hostname. Terminate HTTPS at the trusted edge. Forward the original `Host` at the site root. Reject plaintext or redirect it before authentication. Set the approved site as the enterprise login callback origin. A different Host is rejected by the application with 403 or blocked earlier by the proxy.

3. Replace all sample values. For Compose use a verified package image tag from `manifest.json` or a registry manifest digest. On Kubernetes use the full registry path and the approved `@sha256:…` registry digest. A local Docker image ID and the archive checksum identify different objects. Keep the image platform consistent with the destination.

4. Review the exact file, confirm and download. Verify again with the tools on the deployment host. Run one workspace service per instance. Coding workers and deployment receivers stay on separate, authorized hosts.

## Linux host

Choose **Linux 主机** in the installer. The first visit copies the current instance name, hostname and port. Edits to the native and container drafts then stay separate. Pick systemd or PM2, set the Node.js path and download a service file. Choose NGINX or Traefik to prepare a matching proxy file when needed. Use the same host parameters for both files. After any change, regenerate both and compare them with the trusted checkout.

Follow [Linux hosting](host-install.md) to build the service, set permissions and review the manager. Use [the HTTPS profiles](host-proxy.md) only with a dedicated same-machine entry and one site. The Traefik check uses the live endpoint with a trusted TLS chain. The NGINX command checks the installed configuration. Neither activates the service. The installer saves no certificate or key.

## Docker Compose

Run from the directory containing the approved [Compose file](../../compose.yaml). Use a non-root account with access to this one instance and a clean shell. Adapt the example paths and project name. The file contains exactly the image, HTTPS origin and a loopback port. Shell values can override the downloaded file.

```sh
unset VIBEONE_IMAGE VIBEONE_ORIGIN VIBEONE_HOST_PORT
export VIBEONE_INSTANCE="$HOME/vibeone-shop/company"
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
docker compose --env-file "$HOME/plans/shop.compose.env" -p shop -f compose.yaml config
```

Check the resolved image, instance bind sources, `127.0.0.1` port and origin. After approval and [local image verification](../../deploy/pilot/README.md), start the service with no build or pull. Use that same environment and Compose project for maintenance.

```sh
docker compose --env-file "$HOME/plans/shop.compose.env" -p shop -f compose.yaml up --detach --wait --no-build --pull never
```

## Kubernetes with Helm

Use the [chart](../../deploy/helm/vibeone) in the extracted source. The offline [values example](../../deploy/examples/helm/values.json) contains a dummy digest. Store the real values file securely, outside the release. Validate offline with Helm and kubectl installed. `verify:helm` packages the chart, checks all three routes and exercises invalid values.

```sh
npm run verify:helm
VALUES="$HOME/plans/shop.values.json"
CHART=./deploy/helm/vibeone
helm lint --strict "$CHART" -f "$VALUES"
helm template shop "$CHART" -n shop -f "$VALUES"
```

### Choose a single entrance

- `internal` creates a ClusterIP only. Connect an approved reverse proxy to Service `vo-shop`, port 80.

- `ingress` creates a [networking.k8s.io/v1 Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/). Check the installed controller class and a dedicated `kubernetes.io/tls` Secret for the hostname. Verify HTTP and TLS policy on the controller.

- `gateway` creates a [Gateway API v1 HTTPRoute](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/) referencing an existing Gateway in the release namespace. Specify the exact HTTPS listener name. Inspect the listener, allowed routes, certificate, parent status, `Accepted` and `ResolvedRefs`. No Gateway, DNS or certificates are created by this chart.

### Provision external resources first

An authorized operator must confirm the kube context, isolated namespace, access policy, allowed egress, [Secret safeguards](https://kubernetes.io/docs/concepts/security/secrets-good-practices/) and backup policy. The following example uses an empty, already approved `shop` namespace and the default resource names. For production prefer your secret manager and versioned objects. Use the `create` examples only for a new environment. Keep access restricted, including to Helm release records.

Provide a ConfigMap with only `project.json`, a Secret containing the credential files as individual keys, a separate image pull Secret if needed and a dedicated [persistent volume claim](../../deploy/kubernetes/data.yaml). Confirm the default storage class supports ReadWriteOncePod with reliable file locks. Allow UID and GID 1000 access to the corresponding mount. Reuse the PVC manifest only. Do not apply a second Deployment from Kustomize for the same data.

```sh
kubectl config current-context
kubectl get namespace shop
kubectl get storageclass
```

After human review of the destination, file contents and restrictions, create only the missing objects. Supply a private directory with exactly the required credential files. The chart cannot copy the local database to a new volume. For migrations restore separately before allowing any writer.

```sh
INSTANCE="$HOME/vibeone-shop/company"
kubectl -n shop create configmap vibeone-settings --from-file=project.json="$INSTANCE/project.json"
kubectl -n shop create secret generic vibeone-credentials --from-file="$INSTANCE/secrets/"
kubectl -n shop create -f deploy/kubernetes/data.yaml
helm install shop "$CHART" --namespace shop -f "$VALUES" --wait --timeout 8m
kubectl -n shop get deploy/vo-shop service/vo-shop pvc/vibeone-data
kubectl -n shop rollout status deployment/vo-shop --timeout=2m
```

Confirm the externally resolved HTTPS certificate, `/healthz`, `/readyz`, login and authorized reading and writing of a test requirement. For Gateway API additionally inspect `kubectl -n shop describe httproute vo-shop`. A successful Helm operation alone does not verify edge traffic, persistence or external credentials.

### Upgrade or remove

Schedule downtime. Freeze writes, reconcile active releases and take a verified backup. Keep the previous binary, claims, settings, keys and schema revision available for recovery. Check that exactly one process may write to the database. With versioned configuration or after a secret rotation, update the resource names as appropriate and increment the configuration revision in the planner. Re-render the complete plan and compare all objects.

```sh
helm upgrade shop "$CHART" -n shop --reset-values -f "$VALUES" --wait --timeout 8m
```

After replacing the Pod, read the test record again and confirm the active image digest. If the schema advanced, restore the matching snapshot to a fresh, isolated volume before reintroducing an older binary. Never rely on `helm rollback` to revert a database migration. For removal after approval, `helm uninstall shop -n shop --wait` deletes only the release objects. Check all retained credentials, data and exposure, then handle their lifecycle through company policy. Deleting the entire namespace can destroy these objects.

For ongoing maintenance, use **Kubernetes / Helm → 备份与恢复**. Follow the [four signed snapshot operations](claim-recovery.md) for an independent backup, rehearsal and controlled switch to a new volume.

## Verification record

Helm 3.22.2 and 4.3.3 passed local packaging and rendering. Docker Compose 2.26.1 rendered the generated parameters. A disposable Debian 13 ARM64 host ran K3s v1.36.1+k3s1, Helm 4, [Traefik 3.6.13](https://docs.k3s.io/networking/networking-services) and Gateway API v1.4.0. The restricted namespace served `SHOP-1` through the internal Service and both TLS routes. The test read it again after an uninstall, reinstall and a new image digest. The PVC, settings, application Secret, Gateway and TLS Secret kept their UIDs. This test used local-path ReadWriteOnce. Test the actual CSI driver, storage exclusivity, external controller, backup and restore independently.
