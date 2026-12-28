# A private library for desktop v2 transcripts

[简体中文](portable-library.zh-CN.md) · [One-to-one import](history-v2.md) · [Group evidence](group-archive.md) · [Desktop records](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/session.rs) · [Original writer](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)

## Scope

Keep the optional Rust importer outside the Host. The personal owner selects a standalone SQLite backup, a destination and an explicit list. The command needs local file access only, with no App permissions, network, SDK, provider state or live service. Existing conversations and the [indexed importer](history-import.md) work without it. A group reply may follow several questions, and a saved text file may have no parent turn. Preserve order independently. Never recreate missing relationships, grant old identities access or enqueue a model call.

The library holds read-only text and attachment labels for the personal Host. Reading requires the recorded owner to be the only member and administrator of the recorded project. Opening a new conversation is a separate user action with a current roster and no inherited context. Explicitly review any text you place in a draft. Treat all imported text as untrusted.

## Terminal design

1. Stop the old application. Create two [consistent backups](https://www.sqlite.org/backup.html). Start the separate destination personal Host once, stop it and back up its private directory. Work only on copies. Keep the selected backup, config, destination and optional manifest in private directories with owner-only file permissions. The command refuses links, other owners, journal and WAL sidecars and live targets. It cannot verify the origin of the files or which config a Host normally uses.
2. Review the visible messages, names and saved material in the copy locally. Keep identifiers, titles and confirmation digests out of logs. A manifest avoids putting individual selections into command history. Use a new title for each document. To find source IDs, inspect `SELECT id, updated_at FROM sessions` and the [group query](group-archive.md) in the private backup. Do not inspect profiles, authentication data or SDK configuration.
3. Build from the repository root using `cargo build --locked --manifest-path crates/history-import/Cargo.toml`. Use a single selection with `--group UUID --title TITLE`, `--session UUID --title TITLE` or `--agent-session UUID --title TITLE`. The last two IDs are session IDs. For an atomic batch, replace the selection with `--batch PATH` pointing to a UTF-8 JSON array of 1–32 entries, at most 64 KiB. Replace the example IDs before running.

```json
[
  { "kind": "group", "id": "GROUP_UUID", "title": "Launch review" },
  { "kind": "agent", "id": "BOUND_SESSION_UUID", "title": "Reviewer notes" },
  { "kind": "conversation", "id": "SESSION_UUID", "title": "Design sketches" }
]
```

```sh
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" archive-desktop --backup copy.sqlite --batch selection.json \
  --target personal/chat.sqlite --config personal/host.json --owner owner --project VO
```

The first invocation reports one JSON object on stdout. The preview contains counts and a confirmation digest only. Inspect document counts, omissions and attachment metadata counts before repeating the identical command with `--apply --confirm DIGEST`. Success returns the same summary with `applied` true. A stale, malformed, duplicate or out-of-scope selection returns a non-zero exit status and a short reason on stderr. Check all files and repeat the preview after any change. Never assume that a retry should write a second copy.

## Evidence and storage

- Use [immutable source access](https://www.sqlite.org/uri.html) only after the daemon has stopped. Bound the backup to 512 MiB. Validate the selected [group log](group-archive.md) against the matching events before appending one entry per message in the snapshot's order. Keep unverified names and assign each sender a stable in-document number. Never expose a source ID, project path, tool step or provider profile.
- For an individual conversation verify completed idle rounds, timestamps, exact questions and replies in the stored event log. A bound agent requires one matching binding to the original session and project. Exclude internal group dispatches and materials without reliable personal scope. Store the legacy user and agent as unverified generic labels. Keep the default single-session importer strict and unchanged for bound, group and attachment cases.
- Check attachments and text artifacts against a stored `session_updated` snapshot. Keep only basename and original size for each attachment, never its preview or bytes. Place it after the prompt. Append saved texts in the stored artifact order. Never follow a source path. An empty attachment-only prompt contributes only attachment entries. A conflicting record, unknown status, sensitive marker or unsupported size aborts the entire selection. Automated checks can miss secrets.
- Each document has 1–5,000 entries. A batch holds at most 20,000 entries and 32 MiB of selected text and labels. Each question is at most 32,000 UTF-8 bytes, reply or saved text 128 KiB, title 240 bytes, label 256 bytes, original attachment 4 MiB. The existing 1,000-turn limit applies to individual sessions.
- Store optional `vo_library(id,project,owner,title,kind,updated,count,source_hash)` and `vo_library_entries(archive,seq,kind,timestamp,sender,sender_index,text,bytes)` in the personal database. A document uses a fresh UUID and kind `group` or `conversation`. Entries start at one and use `user`, `agent`, `attachment` or `artifact`. Time is epoch milliseconds. Text entries count UTF-8 bytes. Attachment text is empty. For attachments and artifacts the label occupies `sender` and `sender_index` is zero.
- Confirmation binds the ordered plans to the source evidence, selected destination, observed target metadata, private config, project, owner and titles. Reject duplicate identities in one plan or the destination, even when reading another copy. Apply the documents and all entries in one [SQLite transaction](https://www.sqlite.org/lang_transaction.html) and leave the main Host schema version, active sessions, turns, leases and credentials unchanged. To revert a completed import, stop the Host and restore the verified pre-import backup before making further changes.

## Project selection

For explicitly configured projects the selected owner must remain the sole listed administrator and member. A project created with [personal project management](portable-cli.md#personal-projects) can also be selected by its full generated ID. Accept that registry only in a private directory with sibling `host.json` and `chat.sqlite`, the original owner-only `VO` configuration and its original key variable names. Check the exact project ID, matching owner, active status and seeded steward again under the write lock. Never open owner or node keys. A missing registry, extra user, archived project or missing steward fails before import. The original version-one schema and optional dispatch tables both remain supported.

## Validation

Exercise table creation, owner isolation, pagination, duplicate and rollback behavior in a disposable database. Use synthetic records to check reordered group events, mixed personal and group rounds, missing or changed evidence, metadata-only attachment recovery, malformed selections, stale confirmation, duplicate copies, permissions, unchanged source bytes and an empty execution queue. Run `cargo test --locked --manifest-path crates/history-import/Cargo.toml`.

## Bulk group validation

The desktop journal has no group index. A preview of 32 groups reads the same journal 32 times. Use one bound list of selected group IDs and one pass through the group snapshot array. Query matching events in one scan. Match each event by both group and message UUID. Reject any missing, duplicate, crossed or unexpected evidence before writing. Keep sender numbering per group and materialize the documents in manifest order. A manifest without groups must never require a group snapshot.

A disposable 33,042,432-byte database with 32 groups, 256 selected messages and 8,000 unrelated events returned exactly 256 rows. The query plan had one `SCAN events`. The old release binary took a median 768 ms across three previews on this development machine. Compare both binaries against the same fresh fixture, requiring identical preview counts and confirmation hashes. These measurements cover a local offline operation only.
