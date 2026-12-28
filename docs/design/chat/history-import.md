# Import one personal conversation offline

[简体中文](history-import.zh-CN.md) · [Local Host](local-host.md) · [Original storage at 2820a8a](https://github.com/qymlxin/VibeOne/tree/2820a8a/crates/storage/migrations)

This optional Rust CLI runs separately from the Host. It accepts only an explicitly selected session in a standalone legacy SQLite **backup**. It never searches user directories, reads model credentials, invokes a model or starts a queue. Keep the original database and its application intact. The Host works without this tool. No import endpoint or browser permission is required.

## Prepare private files

1. Stop the old app and use the [SQLite backup mechanism](https://sqlite.org/backup.html) to produce an independent, consistent copy. Keep a second untouched copy. Do not copy a live main database file alone. The importer opens the selected backup read-only using [immutable mode](https://sqlite.org/uri.html). Never alter it during a run. A journal, WAL or shared-memory sidecar prevents import.
2. Start a **new personal** local Host once to create its database, stop it, and back up the destination before applying anything. Confirm that the chosen target project belongs only to you. An archive is visible to anyone subsequently granted membership. Keep sensitive conversations in a dedicated private project.
3. Inspect your backup locally before proceeding. Text may contain secrets or private data. Automatic screening cannot remove every sensitive value. Use only data you have permission to move. To find a session, inspect only IDs and revisions in your private backup with `SELECT id,revision FROM sessions ORDER BY updated_at DESC`. Keep IDs, the new title, paths and the confirmation receipt out of shared logs.

Build the standalone utility from the repository root and run a preview. Replace all sample values with your private test paths. The chosen title is new and the original title is omitted.

```sh
cargo build --locked --manifest-path crates/history-import/Cargo.toml
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" --backup old-copy.sqlite --session SESSION_ID --target personal.sqlite \
  --config personal.json --project VO --owner alice --title "Imported discussion"
```

The default is a dry run. The report contains counts and a SHA-256 confirmation digest. Check the destination and counts. Re-run the same command with `--apply --confirm DIGEST` only after review. The digest binds the selected source data, destination, project, owner and title. A different selection requires a new review. Only an existing local v1 database and a configured project with one matching administrator are eligible. The importer runs as the local file owner offline, so it cannot verify which configuration the Host normally uses. The operator must supply the correct one.

## Evidence and limits

Read the [indexed conversation history](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/storage/src/history.rs) and the session's terminal run records. Require a complete ordered history without reconstruction warnings. Check message order, record identity, run ID, role, delivery state, provider, timestamps and exact prompt text. Only one unambiguous user and assistant pair per terminal run can become a turn. A missing or ambiguous pair, unsupported provider, pending work, attachments, file references, oversized text or inconsistent metadata rejects the entire import. No missing content is inferred from event logs or the truncated UI snapshot.

The archived, paused session has a dedicated archive agent for the source provider. The old user is explicitly unidentified. Original prompts, answers, times and terminal states are preserved. No tool inputs, private thoughts, local paths from metadata, source profiles, leases, SDK contexts or active jobs are imported. A plugin-owned receipt prevents repeating the same source session anywhere in the destination. The transaction rolls back as a unit. Restoring an archive does not send historical messages. New messages after explicit restoration and resumption can use a new context.

For a complete, verifiable record order that cannot form a reliable set of turns, replace the destination arguments with `--export new-private.json`. Preview first and confirm separately. This writes only visible, confirmed user and assistant messages in recorded order, with no inferred pairing or imported session. Use a new private file and compare its SHA-256 with the output digest reported after export. The tool refuses to overwrite a file. Incomplete, pending or suspect history remains in the old backup.

## Supported input

Only individual sessions with the five original migrations are eligible. Group roots and their internal agent conversations are excluded. Limits are 1,000 runs, 50,000 ordered records including omitted steps, 32 MiB of visible text, 32,000 UTF-8 bytes per question and 128 KiB per reply. The archive requires recorded start and finish times. Metadata from the destination file is part of the confirmation, so replacing or changing the database can invalidate a preview. An export filename must end in `.json`. The backup and destination must be private regular files with no hard links. Neither operation recovers old login sessions, tools, permissions or provider state. Treat exported text as untrusted data.

Verification uses only synthetic data in a temporary database. Run `cargo test --locked --manifest-path crates/history-import/Cargo.toml` with the neighboring local Host source present to test the destination schema, recoverable validation errors, rollback and redacted output.
