# Export one desktop v2 group transcript

[简体中文](group-archive.zh-CN.md) · [Private backup procedure](history-v2.md) · [Original records](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/space.rs) · [Original writer](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L1224-L1382)

The optional offline Rust command reads one desktop v2 group from a standalone SQLite backup on Linux or macOS. It needs no Host, App permissions, account or network. It cannot create a session, reconstruct reply chains or resume work. All other features work without the command.

## Preview and confirm

Stop the old daemon, make two consistent backups and keep them in a private directory. Never use or modify a live database. Review visible text and names locally before export. Automatic checks can miss secrets. To find group IDs and counts on the copy, use this read-only query.

```sql
SELECT json_extract(g.value,'$.id'),json_array_length(g.value,'$.messages')
FROM kv_state k,json_each(k.value) g WHERE k.key='space_groups';
```

Build from the repository root. Replace the sample paths, group UUID and digest. Use a private output directory. Preview prints counts and digests only, with no message text or names. Check the count before running the second command.

```sh
cargo build --locked --manifest-path crates/history-import/Cargo.toml
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" export-group --backup desktop-copy.sqlite --group GROUP_UUID --export group.json
"$tool" export-group --backup desktop-copy.sqlite --group GROUP_UUID --export group.json --apply --confirm DIGEST
```

## Evidence and limits

- At `2820a8a`, one message could address several agents. Replies arrived asynchronously without a parent message ID. Preserve the order of `kv_state.space_groups[].messages`. Require one matching `group_message_added` event per message by ID and exact content, independent of event arrival order. Reject missing, duplicate, extra or contradictory evidence. Never join member sessions or infer pairs. A question can stand alone.
- `io.vibeone.group-transcript.v1` contains `senderIdentityVerified: false` and an ordered `messages` array. Each item contains only `timestamp` (Unix milliseconds), `senderKind` (user or agent), `senderName`, `senderIndex` (local to this file, starting at 1) and `content`. Names can change or collide. The old user label cannot establish identity. Original IDs, titles, paths, credentials, tools and model state have no output fields. Protect the plaintext file.
- Open only a regular standalone file in immutable read-only mode. Limit the backup to 512 MiB, group catalog to 16 MiB, transcript to 1–5,000 messages, names to 256 UTF-8 bytes, user text to 32,000 bytes and replies to 128 KiB each. Reject unexpected shapes and common secret markers. Confirmation binds the selected snapshot, output and destination. Create a new private JSON file (0600) and refuse overwrite.
- Validate with synthetic SQLite fixtures, interleaved replies, missing evidence, reused names, stale confirmation, sensitive fields, limits, file permissions and unchanged backup bytes. Run `cargo test --locked --manifest-path crates/history-import/Cargo.toml`. These checks cannot authenticate a backup or establish every installed version's compatibility.
