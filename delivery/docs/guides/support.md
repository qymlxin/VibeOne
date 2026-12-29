# Collect a private support report

[简体中文](support.zh-CN.md) · [Install](install.md) · [Operations and recovery](operations.md) · [Evidence design](../design/delivery/support.md)

Use this host command when the service fails to start, work builds up or restored processes remain on hold. A report covers **all projects in one company instance**. Only an authorized instance operator should collect it. It works without a service login or a network connection. It never uploads, starts a worker, changes settings, takes a backup, runs migrations or retries a deployment.

## Collect and check

Run from the trusted release root using the installed dependencies and Node 22.18 or later. Use the company directory containing `project.json`, `secrets/` and `data/`. Keep the writer running normally or fully stopped. Avoid concurrent startup, shutdown, upgrade, credential rotation, restore and file replacement. Use local storage with SQLite locking. Prefer a read-only instance mount, a separate writable transfer directory and no network in a container.

```sh
umask 077
TRANSFER="$(mktemp -d)"
npm run --silent support:collect -- --dir .vibeone/company --to "$TRANSFER/support.json"
npm run --silent support:verify -- --from "$TRANSFER/support.json"
```

Collection writes a **new** UTF-8 JSON file outside the instance, up to 32 KiB, with mode `0600`. A rerun needs a new filename. Save the `sha256` value from the original successful command separately in a trusted record. Commands print one JSON object with `format`, `bytes`, `sha256`, `configuration` and `database`. Exit code 0 means export or verification succeeded. Either section can still report an issue. On failure, check the arguments, access rights, file type and available space. The error intentionally omits input and local path details.

A recipient can use the same release and just the report. Set `TRANSFER` to the receiving directory and `EXPECTED_SHA256` to the independently retained 64 lowercase hexadecimal characters. Leave the file exactly as written, including its final newline. Verification refuses linked files and POSIX files with any group or other permissions. Check platform access control lists separately.

```sh
npm run --silent support:verify -- --from "$TRANSFER/support.json" --sha256 "$EXPECTED_SHA256"
```

Verification checks the fixed `io.vibeone.support.v1` format, canonical encoding, allowed fields, count relationships and built-in `contentSha256`. The optional pin checks the entire file. The built-in checksum detects corruption. Anyone able to replace a report can also recompute it. Verification by itself cannot establish the author, freshness, data integrity of the instance or security compliance.

## Read the evidence

Open the verified JSON locally. `report.capturedAt` is the UTC start of collection. The settings and database readers each have an eight-second timeout. They observe separate points in time. An unavailable section omits its counters, so treat those numbers as unknown. `ready` means that section could be examined. It does not certify health.

| Section | What to check |
| --- | --- |
| `runtime` | Package, Node and SQLite versions, platform and architecture belong to the collector. Compare them with the deployed release separately. |
| `storage` | Review `shared` permission classes and `unsafe` links or unexpected file types. `private` only means group and others have no POSIX mode bits. `unchecked` means a separate permissions review is needed. `available` groups free data-volume space at 256 MiB, 1 GiB and 10 GiB. Check real capacity before an upgrade. |
| `configuration.coverage` | Each field counts projects with an option configured. Compare with `projects`. Check expected intake APIs, chat, issues, draft bots, runners, builds, deployment, production, monitoring, alerts, subscriptions, metrics and audit access. Optional gaps can be intentional. Use [project readiness](install.md) for real activity. |
| `configuration.targets` | These counts refer to environments. Check production targets without builds, production targets missing signed pipeline receipts and targets with missing or cross-environment health references. Review [connections](connections.md) before any change. |
| `configuration.references` | File metadata only for up to 4,096 distinct credential references. Review missing, unreadable, shared and unsafe entries. A linked, empty or over-32-KiB file is unsafe. The collector never opens a credential file. Confirm actual values separately with a private `instance:check`. |
| `database.mode` | `wal` reads committed work including the write-ahead log. `standalone` reads a quiet single file. Neither mode proves whether a server process is running. |
| `database.audit` | `events` counts stored events. `latest` groups the last event by sequence into none, within a day, within seven days, older, invalid or over five minutes ahead of collection. Check clock synchronization before interpreting timing. |

### Work and recovery

- `database.work` counts current records across the database. Check pending intake, runs queued at least 15 minutes by last update and active runs lacking a current lease. Review runner availability, queues and interrupted or failed history. Failed attempts can remain after a later success.

- Review open and acknowledged incidents, especially the critical subset. Match pending and failed plugin deliveries, unknown feedback outcomes and outstanding deployment attempts with the authorized upstream system before retrying. For requirements in release or observation, only the latest attempt on the latest release counts. `uncertainDeployments` is included in `unsettledDeployments`.

- `database.recovery.markers` counts project restore events. A single restore can produce several markers. Review interrupted runs marked by restore, monitor holds and held subscription deliveries against the [recovery procedure](operations.md). Some counters overlap. Release uncertainty and unknown feedback can also arise independently of recovery. No action resumes automatically.

### When a section is unavailable

- `missing` or `empty` can be normal for a new database. For an existing deployment verify the instance root and mounted volumes before starting a service. `unsafe` and `unreadable` call for a local file-type, access and storage check.

- `invalid` settings failed JSON or field validation. `inconsistent` settings failed static relationship checks with local credential placeholders. When `references.state` is `incomplete`, counts for a partial credential list are omitted. `limited` means a bound such as the 8 MiB settings limit, reference count, memory or time limit was reached.

- `busy`, `changed` or an `incomplete` database calls for a new report during a stable period. Preserve the database, WAL, shared memory and journal together. Never delete those files to force collection. For `unsupported`, compare `schema` with the matching trusted release and follow the tested upgrade or recovery procedure.

## Safe trial

Use a fresh disposable directory and synthetic names. Before the first service start, expect `configuration` to be `ready` and `database` to be `missing`. Remove the temporary trial including generated credentials under your organization's cleanup procedure.

```sh
umask 077
TRIAL="$(mktemp -d)"
npm run --silent instance:init -- --dir "$TRIAL/company" --project TRIAL --name Trial --owner Operator --runner >/dev/null
npm run --silent support:collect -- --dir "$TRIAL/company" --to "$TRIAL/support.json"
npm run --silent support:verify -- --from "$TRIAL/support.json"
```

Review the file before any separately approved transfer. The report omits credentials, paths, names, identifiers, business text, configuration, logs and backup files. Version numbers, collection time and aggregate activity may still be sensitive. Use a private transfer channel and a short retention period. Keep the original instance, private settings, logs, credential directory and backups on the authorized host.
