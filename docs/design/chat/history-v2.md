# Offline import of desktop v2 conversations

[简体中文](history-v2.zh-CN.md) · [Indexed v1 backups and private-file precautions](history-import.md) · [Desktop v2 schema](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/store.rs) · [Event producer](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)

[Read-only group archive](group-archive.md) exports ordered messages separately. It does not infer links between group prompts and asynchronous replies.

The Electron client at `2820a8a` connects to a daemon backed by `vibeone_v2.sqlite3`. Its serialized `sessions.payload` and event journal differ from the indexed history in the same revision's `crates/storage`. The optional offline Rust importer keeps the existing indexed format as its default. Select the desktop format explicitly with `--source desktop-v2`. Never guess the source from its file name or fall back between formats. This utility requires no App permission, running Host, SDK, account credentials or network connection. The Host and its other clients work independently of it.

## Operator procedure

1. Stop the old daemon and all clients. Make a consistent standalone [SQLite backup](https://sqlite.org/backup.html) with no journal, WAL or SHM sidecars. Keep an untouched second copy. Protect both copies in a private directory. Never select the live database. Inspect only the backup locally, for example with `SELECT id, updated_at FROM sessions ORDER BY updated_at DESC`. Review visible text for confidential information. Automatic checks cannot detect every secret or prove the backup's provenance.
2. Start a separate personal Rust Host once, stop it and back up its target database and configuration before importing. Use a project with exactly one matching administrator. Anyone granted access to that project later could read its archives. Keep paths, IDs, titles and receipts private.
3. Build as in the [offline import guide](history-import.md). Replace the example values below and preview a single session. The command prints counts and a confirmation digest without message bodies. Confirm only after checking both backups, the source selection, destination and planned counts.

```sh
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" --source desktop-v2 --backup desktop-copy.sqlite --session SESSION_UUID \
  --target personal/chat.sqlite --config personal/host.json --project VO \
  --owner owner --title "Desktop archive" --archive-engine codex
```

The old profile was editable. The actual engine used on each turn cannot be established from the final profile. For an archive choose `--archive-engine codex` or `--archive-engine claude` explicitly. This sets the destination agent for possible future messages only. Mark historical authorship and engine as unverified. The tool never reads the old profiles, restores ACP, replays text, launches an SDK or copies provider contexts.

For JSON only, replace the arguments starting with `--target` with `--export new-private.json`. No engine selection is needed. Both paths default to a dry run. Repeat the command with `--apply --confirm DIGEST` after review. Changing the plan requires another preview. JSON export never overwrites an existing file. Archive a verified session paused with no jobs. A single transaction records a format-specific receipt so another copy of the same session cannot be imported twice. Restoring and resuming an archive never resends its history. Treat the texts as untrusted data.

## Eligibility and verification

- Require one standalone idle session. Compare its UUID, title, workspace, status and update time with its row. Use workspace metadata only for consistency checks. Never open that directory. Reject queued items, attachments, unfinished or contradictory steps, duplicate turns, missing replies, errors, cancellation, unsupported fields or invalid time order. Reject Agent and team bindings, group message links and the daemon's group routing prefix. Do not invent human authorship.
- Check the ordered array of turns against the selected session's persisted `turn_started` and `turn_completed` records in SQLite insertion order. Require matching IDs, timestamps, exact questions and final replies and consistent success states. Never fill gaps from deltas or reasoning. Other sessions, event payloads for tool activity, private steps, code changes and artifacts do not become messages. Neither export nor import allows an incomplete pair.
- Reuse read-only immutable source access, size caps and sensitive text checks. Limit a snapshot to 32 MiB, a session to 1,000 turns and 50,000 omitted steps, changes and artifacts in total, a question to 32,000 UTF-8 bytes and an answer to 128 KiB. Successful archives use each turn's recorded start and end time. An unverifiable session stays in the old backup.
- Exercise both legacy schemas with temporary synthetic databases. Check unchanged source bytes, preview, confirmation, stale plans, duplicate copies, wrong format, group exclusion, incomplete events, sensitive content, rollback and an archive with no executable work. Run `cargo test --locked --manifest-path crates/history-import/Cargo.toml`. These fixtures cannot establish compatibility with every installed version.
