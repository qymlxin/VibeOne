# Retain project audit events

Administrators can open Audit → Export, choose the most recent 500 events or the exclusive sequence from the previous interval, review and download the current batch. Start at 0 for the beginning. The export is independent of the page search. Check the file before moving to the next batch. Ordinary project members retain their existing timeline access. This feature excludes notes and display names. Project, actor and object identifiers can still be sensitive.

Use [connection setup](connections.md) to enable 审计采集. Provide only the project’s generated `auditKey` to the collector in an owner-only file (0600). This is distinct from personal, subscription and metrics credentials. Use a trusted HTTPS origin without a path or trailing slash and one fresh directory per segment. Plain HTTP is allowed only on numeric loopback for isolated testing.

```sh
npm run -s audit -- collect --origin https://work.example --project SHOP --key-file /private/AUDIT_KEY --to /vault/001
npm run -s audit -- verify --from /vault/001 --checkpoint-sha256 SAVED_DIGEST
npm run -s audit -- collect --origin https://work.example --project SHOP --key-file /private/AUDIT_KEY --resume /vault/001 --checkpoint-sha256 SAVED_DIGEST --to /vault/002
```

Record the returned `checkpoint` independently for each segment and use the corresponding value in place of `SAVED_DIGEST`. A segment contains up to 20 batches (`--batches 1` to `20`), a private newline-delimited `events.jsonl` and a final `checkpoint.json` with its hash and previous checkpoint reference. Only ingest completed, verified segments. When `more` is true, resume from the last segment to finish its fixed interval. Otherwise the next collection starts a new interval. A segment can be empty. Never edit positions or overwrite a failed segment. Retry from the last verified checkpoint to a new directory. Coordinate readers with a single operator and store backups separately.

Each line is a [CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) JSON event in the same form as an unsigned plugin payload. For central logging, parse structured JSON and add your instance identity. Deduplicate on instance, `source` and `id`. Use protected access logs for read activity. Restore and privileged database changes require reconciliation against the retained log. A checksum without a trusted copy provides damage detection only. These files are neither a signed ledger nor a database backup.

A custom client uses `GET /api/audit/SHOP` with `Authorization: Bearer …`. Set `after=0` and `limit=500` initially. Save `cursor` after durable ingestion. Pass that value in `after`, reusing `through` until `more=false`, then omit `through`. Project sequence gaps are expected. Never skip to a guessed position after HTTP 409. Confirm source instance, snapshot age and trail. HTTP 429 means reduce collection frequency and observe `Retry-After`. The machine route allows up to 90 requests per minute. Administrators use `/api/projects/SHOP/audit-export` with their own identity. See [design](../design/delivery/audit-export.md).
