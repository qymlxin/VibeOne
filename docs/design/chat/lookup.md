# Locate earlier messages in the current project

[简体中文](lookup.zh-CN.md) · [Interactive study](lookup.html) · [Host contract](host-v1.md) · [Original palette](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/search/GlobalSearchPalette.tsx)

## User flow

Keep Ctrl or Cmd K and instant title filtering. The old palette looked at the active conversation and up to six recent messages per group. Add an explicit **查找历史消息** control to search the project’s unarchived conversation prompts and replies, including turns before the loaded history. No background query on each keystroke. Review the literal matching behavior in [GitLab exact search](https://docs.gitlab.com/user/search/exact_code_search/). Display conversation title, turn number, time, prompt or answer and a short plain text excerpt. Highlight matching text without HTML or Markdown. Open the matching turn by session ID and sequence, keep drafts scoped to their original session, and indicate missing or unavailable results. The main client controls navigation and surrounding history.

Use the existing modal and keyboard focus. Keep searching above title results on narrow screens. Show validation, progress, cancellation, retry, no match, partial progress and continuation as separate states. Changing the query, switching projects or closing the modal aborts stale work and clears excerpts. When a window has no matches, check up to eight consecutive windows per explicit user action. Then offer **继续查找**. Preserve progress on cancellation and retry. Keep the latest page visible and support returning to the preceding results without rescanning. Verify wrapping at 320 px, dark and light themes and keyboard operation.

## Privacy and contract

`POST /v1/projects/{project}/lookup` requires the primary user’s current project membership, including viewers, exact Host Origin and JSON. Read only. No Idempotency-Key, URL parameters, cookies as credentials, cache, plugin dispatch, SDK access, remote retrieval or logging of search text. Protect request bodies in ingress and operator logs. Exclude archived conversations, private archives, hidden context, attachments, tool steps and credentials.

Body `{query,before?}` is limited to 1 KiB. After trimming, require 1–80 Unicode characters without controls. Match a literal substring, folding ASCII case and preserving Chinese text, punctuation, wildcards and other code points. No regex, accent folding or linguistic segmentation. Prompt wins if both fields match. Return `{items:[{sessionId,title,seq,updatedAt,source,snippet}],scanned,before?}`. Source is `text` or `answer`. Keep at most 40 Unicode characters on each side plus clipping markers. Timestamps use Unix milliseconds.

Scan in descending insertion order. The optional cursor is the last examined turn UUID in this project, including a skipped archived row. Resolve it only inside this project and reject an unknown or foreign cursor. Scanned counts examined rows. Never expose a global database sequence. Each response includes no more than 20 hits, 4096 rows examined and 1 MiB of prompt and reply content. A window may have zero hits and still have a cursor. A later window excludes new insertions above its cursor. Edits or archives can affect a later request. Search again for a fresh view.

## Host cost

[SQLite trigram search](https://www.sqlite.org/fts5.html#the_trigram_tokenizer) omits shorter full-text queries. [PostgreSQL trigram search](https://www.postgresql.org/docs/current/pgtrgm.html) can fall back to a full index scan. Keep literal semantics even for one Chinese character. Add one ordered project and ordinal or ticket index. Bound the work by row count and byte count. See [SQLite byte lengths](https://www.sqlite.org/lang_corefunc.html#octet_length), [PostgreSQL string functions](https://www.postgresql.org/docs/current/functions-string.html) and [ordered index reads](https://www.postgresql.org/docs/current/indexes-ordering.html). No new search daemon, provider or database extension. The database receives project, cursor and limits only. Search terms stay in Host process memory.

Keep the ordinary SQLite writer free. Open one verified, read-only [WAL](https://www.sqlite.org/wal.html) connection at startup with no symlink following. Recheck personal project membership in the read transaction. Use one bounded [Tokio blocking task](https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html) at a time and stop abandoned work. Limit Go lookup concurrency independently of ordinary requests. Use a PostgreSQL read-only snapshot, a request deadline and bounded transfers. Test long answers, Unicode, cursor isolation, revisions, archived projects, viewer reads, device and node denial, cancellation, stale responses, 25,000 turns and concurrent readers using only synthetic data.

For a release-mode SQLite check with interleaved space requests, use the [local history workload](insights.md#implementation-and-verification).

### Reproducing the Go check

The Go Host starts with 32 rows and only fetches the remaining allowance when needed in the same snapshot. Set `CHAT_TEST_DATABASE_URL` to a disposable PostgreSQL database, then run the following command from `services/chat`.

```sh
CHAT_TEST_HISTORY_LOAD=1 go test -count=1 -run '^TestLookupLoad$' -v ./internal/host
```

This uses a private schema and synthetic data. It measures 48 concurrent authenticated handlers across 25,000 turns, including common hits, missing terms and seven consecutive windows. Two Host instances use separate pools in one process. The probe includes PostgreSQL and JSON encoding. It excludes external HTTP transport and gateway costs. It prints timings without imposing a machine-dependent test threshold.

### Shutdown and offline imports

On a graceful stop, drain HTTP requests, stop lease maintenance and close the read connection while the writer is still alive. A cancelled blocking task can outlive its HTTP request. Acquire the reader mutex during shutdown so that task releases its connection first. Declare the reader before the writer for ordinary [Rust field destruction](https://doc.rust-lang.org/reference/destructors.html). Leave [WAL cleanup](https://www.sqlite.org/walformat.html) to SQLite. Never remove sidecars manually or relax importer checks. On a private Host with no external connections, verify a graceful SIGTERM releases both sidecars and committed data survives a restart.
