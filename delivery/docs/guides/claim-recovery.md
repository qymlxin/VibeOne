# Back up and restore a Kubernetes instance

[简体中文](claim-recovery.zh-CN.md) · [Installer](installer.md) · [Host snapshots](operations.md) · [Design](../design/delivery/claim-recovery.md)

Keep the original volume until an operator has tested a restored copy. Use the [maintenance chart](../../deploy/helm/vibeone-recovery) in the verified source tree with an image from the same kit. This procedure manages the VibeOne database only. Retain matching settings, user credentials, repositories, worker checkouts and keys separately. Record the last admitted write and your permitted data loss and downtime.

## Prepare independent storage and proof

The example is an installation named `shop` in namespace `shop` with an existing PVC named `vibeone-data`. A PVC is a claim on persistent storage. Verify the cluster, volume identities, access control, available space and release image digest first. Only authorized operators should create Pods or Jobs that can mount these volumes or keys. Use encrypted storage, prevent other writers and deny unnecessary network access. Restrict access to the retained Job output.

- Provision `shop-archive` for encrypted snapshots, separate from the original data. For restore, provision `shop-new` on another empty volume with POSIX locking, sync and hard-link support. Prefer [ReadWriteOncePod](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) on compatible CSI drivers. Distinct names alone cannot prove distinct backing storage. UID and GID 1000 need access. Allow at least one complete database copy plus space for migration, journal and growth on the target and temporary disk. Each backup consumes another full copy on the archive.

- Use the approved key management process for a dedicated Ed25519 signing key. Provide a Secret `shop-sign` with `private.pem` (PKCS#8) only for backup. Supply an independent Secret `shop-verify` with trusted `public.pem` (SPKI) for all reads. Keep key material out of values and logs. Project only the selected PEM, up to 4096 bytes, as a read-only file. After rotation create a new Job with the correct key for that recovery point. A mounted [Secret subPath](https://kubernetes.io/docs/concepts/configuration/secret/) does not receive live Secret changes.

- Open verified `install.html` offline or enter **集成与插件 → 安装 VibeOne → Kubernetes / Helm → 备份与恢复** as an administrator. Set namespace, immutable service image, optional pull Secret, snapshot ID `week-01` and required claim and key names. Every value is local to the browser. Check the preview, acknowledge and download. Editing clears confirmation. Returning to installation discards the maintenance form.

## 1. Quiesce and back up

In **备份**, choose the original and archive PVCs and the signing Secret. Use a fresh identifier for every attempt. From the verified source root render locally and review the only object, a Job with a fixed command. Confirm the intended namespace and a read-only source mount. No Helm hook or automatic backup schedule is installed.

```sh
umask 077
kubectl config current-context
kubectl -n shop get deployment/vo-shop pvc/vibeone-data pvc/shop-archive
CHART=./deploy/helm/vibeone-recovery
helm template backup-week-01 "$CHART" -n shop -f week-01.backup.values.json > backup.yaml
kubectl -n shop create --dry-run=server -f backup.yaml
```

During an authorized maintenance window, pause traffic, callbacks, worker hosts and reconcilers that could restart the application. Resolve active deployments with operators. Stop the single writer cleanly, wait for all its Pods to terminate and confirm the original claim has no remaining users. The following selector assumes the Helm deployment above. For a custom Deployment use the actual selector, name and volumes.

```sh
kubectl -n shop scale deployment/vo-shop --replicas=0
kubectl -n shop wait --for=delete pod -l app.kubernetes.io/instance=shop --timeout=3m
kubectl -n shop get pods,pvc
```

After confirming a clean shutdown, submit the reviewed Job. Check its condition and logs. `Complete` and a signed result are required. Retain the database `sha256`, timestamp, `schema`, `lastEvent`, public key identity, image digest and installation identity independently. Copy the entire `snapshot-week-01` directory to protected off-cluster storage. Keep the manifest and signature alongside the database. Only after the backup Job releases its mounts can the original service be started again. Keep traffic paused for a planned cutover.

```sh
kubectl -n shop create -f backup.yaml
kubectl -n shop get job/vo-dr-backup-week-01
kubectl -n shop wait --for=condition=complete job/vo-dr-backup-week-01 --timeout=61m
kubectl -n shop logs job/vo-dr-backup-week-01
```

If continuing on the original volume after a routine backup, restore the single replica and verify readiness and access before resuming traffic.

```sh
kubectl -n shop scale deployment/vo-shop --replicas=1
kubectl -n shop rollout status deployment/vo-shop --timeout=8m
```

## 2. Verify and rehearse

Use **校验** then **演练**. Supply the same snapshot ID and archive, the verification Secret and the independently saved 64-character database digest. Both read only the archive. The second also restores in temporary storage, applies migrations, checks holds and removes the copy. Use the generated commands to render both files. Inspect and run one Job at a time. Wait for completion, check logs and confirm the mount is released before starting the next operation.

```sh
helm template verify-week-01 "$CHART" -n shop -f week-01.verify.values.json > verify.yaml
helm template drill-week-01 "$CHART" -n shop -f week-01.drill.values.json > drill.yaml
```

Use the same sequence for each reviewed manifest. Replace `verify` with `drill` for rehearsal and `restore` for the separately approved restore below. A failed Job can be inspected immediately. The timeout only limits how long the client waits. Confirm completion separately.

```sh
ACTION=verify
kubectl -n shop create --dry-run=server -f "$ACTION.yaml"
kubectl -n shop create -f "$ACTION.yaml"
kubectl -n shop wait --for=condition=complete "job/vo-dr-$ACTION-week-01" --timeout=61m
kubectl -n shop logs "job/vo-dr-$ACTION-week-01"
```

Confirm `signed` and `pinned` are true. Compare `schema`, `lastEvent` and `sha256` with the backup. Record `recovered` and its hold counts from the drill. Test the matching settings, external access restrictions and service health separately.

## 3. Restore and cut over

Choose **恢复**, repeat the trusted inputs and specify both original and new claims. The original name is checked solely to rule it out. The Job mounts the archive read-only and writes only the new PVC. If restoring from off-cluster storage, first place the intact `snapshot-week-01` directory at the root of an isolated archive claim. Never restore into a live data directory.

```sh
helm template restore-week-01 "$CHART" -n shop -f week-01.restore.values.json > restore.yaml
```

Inspect the manifest and follow the previous Job steps with `ACTION=restore`. Compare the recovery summary with the rehearsal. Confirm all Jobs are complete, and the target contains a single published `delivery.sqlite` without `.vibeone-staging`. A fresh filesystem may also have `lost+found`. Keep the original volume and the matching service configuration.

For a cutover, reconcile writes made since the backup. Keep ingress, callbacks and workers stopped. Block external side effects until reviewed. Confirm the old writer is stopped. In the full [service chart values](installer.md), update `claim` to `shop-new` and increment `revision`. Review all other settings, including the exact image. Upgrade with one replica. Confirm only the selected claim is mounted. Check readiness, login, the test requirement and `instance.restored` before reopening traffic. Follow the [recovery holds](operations.md) process for project invitations, monitors, callbacks, worker runs and uncertain releases. Never run both copies against the same external systems.

To return, stop the restored writer, reconcile any intervening writes and redeploy with the original values, image and retained original claim. A Helm rollback alone cannot reverse data changes. Never resume the old copy after accepting writes on the new one without an explicit reconciliation decision.

## Failures and scope of verification

While a restore is running, `.vibeone-staging` reserves the target before snapshot verification. Another Job must stop even if no database is visible yet. If this directory remains after all Jobs finish, preserve the claim and investigate the logs before any cutover. A rejected proof can leave the claim empty when no output was created.

Jobs run once, with no retry, a one-hour execution deadline and a one-day retention after termination. Preserve logs outside the Job. A duplicate ID or a nonempty target must be investigated. Use a fresh destination for another attempt. Never delete a WAL, journal or staging directory to bypass a failure. On journal detection return the original volume to the approved service under isolation, allow normal recovery and stop cleanly again. For key or digest mismatches, compare independent records and never fall back to unsigned recovery.

`npm run verify:helm` checks both packaged charts locally. `npm run verify:installer` checks the offline downloads. With Helm 4.3.3 on a disposable ARM64 K3s 1.36.1 cluster, separate original, archive and restore claims used `local-path`. Signed backup, verification, drill and restore succeeded. A bad digest, repeated backup and repeated restore failed. Over HTTPS via Traefik Gateway API the same `SHOP-1` was readable after cutover and return. The restored event position was 2 versus 1 on the original, and the original PVC UID stayed constant. Customer storage, permissions, volume size, off-cluster recovery time and loss limits still require site acceptance.
