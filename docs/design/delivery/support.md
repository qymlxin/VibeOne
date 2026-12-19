# Local support diagnostics

An instance operator needs a small report when a service will not start, workers stall, a migration appears pending or a restored project remains paused. Keep the existing [project readiness](readiness.md), [audit export](audit-export.md) and [backup checks](backup-check.md) for investigations requiring project rights or private evidence. This host command covers one company instance. It does not sign off security, probe a live endpoint, grant access or authorize a retry.

## Evidence and limits

[Troubleshoot collectors](https://troubleshoot.sh/docs/support-bundle/collecting/) and [its open specifications](https://github.com/replicatedhq/troubleshoot-specs) separate the selection of evidence from later analysis. [sos report](https://github.com/sosreport/sos/blob/main/sos/report/__init__.py) illustrates why broad host collections need scrubbing. Start with a closed set of counters, version numbers and enums. Omit raw files and commands, logs, settings, environment variables, identifiers, paths, personal data, messages, source code, prompts, notes, endpoints, secrets and snapshots. Only a UTC collection time may appear as a date. The report and the size of the installation remain internal information.

1. Record the collector's package, Node and SQLite versions, coarse platform and architecture, permission classes and a free-space band on the instance data volume. Do not infer the running service version, available memory or vendor readiness. Distinguish missing, inaccessible and unsafe linked files. Refuse a linked instance root.

2. Parse at most 8 MiB of local project settings with the existing contract. Recheck structural relationships with distinct local placeholders per credential reference. Never open credential files. Inspect only metadata of up to 4,096 distinct references and classify missing, unsafe and broadly accessible entries. Count projects with each optional connection class, projects without a deployment target and production gaps including missing build checks, missing signed receipts and mismatched health references. A missing option alone is not a failure. Skip incomplete reference lists.

3. Query only the supported schema inside a single read transaction. Aggregate queued runs and runs waiting at least 15 minutes, active runs with no current lease, pending intake, open incidents, plugin failures, replies needing reconciliation and outstanding or uncertain deployment attempts. Include coarse age of the last audit event by sequence. Count restore markers, restored run interruptions, paused monitors and held deliveries separately. These numbers may overlap. Never attribute every missing receipt or uncertain reply to a restore.

## Collection safety

Use only trusted, local, operator-controlled paths. Isolate settings and database reads in separate [bounded Node subprocesses](https://nodejs.org/download/release/v22.16.0/docs/api/child_process.html) with no inherited environment or shell, at most 8 seconds and 32 KiB of output per part. Return a named unavailable state on failure, never a zero estimate or a raw error. A failure of one part preserves all other evidence. Use read-only mounts and no network in containers. No command loads the server, obtains its lease, runs migrations, initiates a database backup or opens an SDK.

Use the [Node SQLite reader](https://nodejs.org/download/release/v22.21.0/docs/api/sqlite.html), [trusted-schema precautions](https://www.sqlite.org/security.html) and query-only mode. An active [write-ahead log](https://sqlite.org/wal.html#read_only_databases) requires existing regular WAL and shared-memory files. Request read-only shared memory in the SQLite [Unix](https://raw.githubusercontent.com/sqlite/sqlite/master/src/os_unix.c) and [Windows](https://raw.githubusercontent.com/sqlite/sqlite/master/src/os_win.c) file systems. For a quiescent single file use [immutable URI mode](https://www.sqlite.org/uri.html) only after excluding side files. Recheck file identity and quiescence after collection. Skip incomplete sets, rollback journals and transitions. Administrators should avoid concurrent starts, stops, file replacement and upgrades.

## Commands and verification

```sh
npm run --silent support:collect -- --dir /company --to /transfer/support.json
npm run --silent support:verify -- --from /transfer/support.json --sha256 "$EXPECTED_SHA256"
```

Create one new 0600 file outside the instance. Refuse links, overwrite, invalid or repeated arguments and files larger than 32 KiB. Require a canonical UTF-8 JSON envelope with an internal SHA-256 checksum over the strict report. Return the full file's SHA-256 and status summary on stdout. Verify without an instance, configuration or network. A separately kept optional digest pins exact bytes. A self-contained checksum only detects corruption and cannot authenticate the source. Operators review the report before any separately authorized transfer.

Test fresh, running and stopped test instances, unsupported versions, missing and damaged storage, incomplete WAL files, permission and symlink failures, realistic recovery holds, leaked-field canaries and changed reports. Check online results against uncheckpointed writes. Compare database and side files byte for byte, including their membership. No web interface changes.

## Container delivery

The same command is available from the verified service image on hosts without Node. Use Docker [read-only bind mounts](https://docs.docker.com/engine/storage/bind-mounts/#use-a-read-only-bind-mount) and explicit action selection. Collection accepts an existing instance root with incomplete content. It binds that root read-only, binds a separate writable transfer directory and accepts a new filename under `/transfer`. Verification binds only the read-only transfer directory. Both commands disable pulls and networking. Neither operation mounts the Docker socket. This host-only feature retains the existing administration flow and has no application page. Test active, stopped and incomplete instances, duplicate targets, attempts to change directories or go online, an incorrect digest and the original directory permissions.

Count projects that have Feishu, DingTalk or [WeCom](wecom-intake.md) once under `coverage.chat`. An offline settings check exposes only counts and cannot establish a live connection. Verify that adding a WeCom-only project exposes neither account IDs nor secret names.
