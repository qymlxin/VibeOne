# Back up and recover a Kubernetes installation

[简体中文](claim-recovery.zh-CN.md) · [Deployment planner](installer.md) · [Service operations](../../guides/operations.md)

## Scope and references

An operator needs to back up a single-writer installation using the same immutable service image, prove a recovery point and practice a cutover. Take the separation of backup, check and restore from [K8up](https://github.com/k8up-io/k8up) and the conservative existing-resource policy from [Velero](https://velero.io/docs/main/restore-reference/). A dedicated [Kubernetes Job](https://kubernetes.io/docs/concepts/workloads/controllers/job/) can execute twice even when restarting and retries are disabled. Protect publication in the filesystem as well as the scheduler. A [PersistentVolumeClaim](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) (PVC) reserves storage. ReadWriteOnce can still allow more than one Pod on a node. Prefer ReadWriteOncePod where supported.

The application reads no Kubernetes credentials. An operator in a controlled namespace separately manages access, quiescence, encrypted independent backups, claims, signing material, network isolation and the service rollout. Capture secrets, configuration, repositories and runner checkouts separately. A snapshot on a claim in the same cluster alone cannot survive a cluster loss.

## One Job and four actions

Render the `vibeone-recovery` chart separately using an exact service digest. Generate only one short-lived Job with zero retries, a deadline, a private disk scratch volume, a read-only root and the [Restricted](https://kubernetes.io/docs/concepts/security/pod-security-standards/) settings of the main service. No hooks, service account token, application Secrets, chart-managed volumes, network calls or automatic scaling. Read only the selected Ed25519 PEM file from a dedicated [Secret](https://kubernetes.io/docs/concepts/configuration/secret/) using a read-only file mount. Stage the key as a private regular file on a separate memory volume. Require an independent public key and pinned database SHA-256 for all reads. Never put key material in values, command lines or output.

1. **Backup** requires traffic and runners paused, service replicas at zero and all other mounts removed. Mount data read-only. [SQLite WAL](https://www.sqlite.org/wal.html) can contain committed transactions. Refuse journal sidecars, linked sources or changes across a checked copy. Require a clean shutdown. Use the existing SQLite backup and signing path on private scratch, and a fresh snapshot directory on a distinct archive claim. Never remove a sidecar to force success.

2. **Verify** mounts the archive read-only. Validate the signature, independent digest, integrity, schema marker and event boundary using the normal snapshot verifier. Failures return a bounded reason without content or paths.

3. **Drill** also exercises migration and recovery holds on disposable storage. Report the original and recovered event boundary and hold counts. No original data or target volume is mounted.

4. **Restore** mounts only the read-only archive and a new, distinct, empty data claim. Restore to a private staging directory and verify holds. Publish the complete database by an exclusive same-volume hard link, then remove the staging link. An interrupted or repeated Job cannot replace existing work. Reject unsupported filesystems. Do not start a service. The operator confirms results and performs a separate single-writer cutover or return to the retained original.

### Reserve the restore volume before reading the snapshot

Two Jobs can both see an empty claim. If the second checksum finishes late, the first Job may already have published its database and removed its staging directory. The second Job can then recreate that directory and leave an extra copy. Reproduce this ordering with a delayed snapshot read on disposable data.

Create `.vibeone-staging` exclusively with owner-only access before any asynchronous verification. Check the claim again after creating the directory to catch a previous publication between checks. Keep the existing restore routine and its fresh output directory inside that reservation. Publish one verified database with the same exclusive link and sync order. On failure, release only this Job's own empty reservation. Preserve interrupted, nonempty or pre-existing work for inspection. Confirm that the first call reserves the claim immediately, the second fails, a failed proof leaves the target clean and a successful restore leaves exactly one database. The planner and the Job interface stay unchanged.

## Interface before implementation

In the Kubernetes / Helm installation form, place **备份与恢复** below the deployment method selector. Switch in place, preserving the draft and restoring keyboard focus on return. Reuse the same two-step header, four compact operation choices, form grid, right-hand summary and check list. On narrow screens the choices wrap to two columns and the summary follows the form. Show source, archive, destination impact and key purpose for the selected action. Accept only object names and digests. Start empty except shared deployment fields. Clear stale trust fields when switching action. Put errors beside the field with focus and explain how to retry a failed download. Recheck all fields before preview. Require an explicit checkbox before downloading JSON. Show only local Helm rendering commands.

Validate the standalone study in light and dark at 1440, 930, 390 and 320 px, including keyboard navigation, initial and invalid states, checks, editing, download failure and return. Reuse the accepted view in the offline file and the authenticated planner. The planner has no remote loading state inside an already loaded form. Retain the parent loading and error screens. Test local-only downloads, Helm 3 and 4 rendering, invalid input rejection, interrupted work, duplicate runs, missing and mismatched proofs and a real Kubernetes backup, drill, restore, switch and return on disposable data.
