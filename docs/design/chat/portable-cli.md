# Terminal access to personal and server Hosts

[简体中文](portable-cli.zh-CN.md) · [App source checks](portable-author.md) · [Client setup](cli.md) · [Host v1](host-v1.md) · [Operations](operations.md) · [Earlier commands](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/cli/src/main.rs)

## Terminal design

The optional Rust client stays independent. Use [vibeone-local serve](local-host.md) for a foreground personal Host. The terminal never starts a daemon, talks to model services, reads provider credentials or runs code from an App. The Host applies project roles, queue capacity, idempotency, process isolation and permission checks on every request. Review individual requests only in the originating user’s primary interface or [foreground terminal](portable-decisions.md).

A read prints neutralized terminal text. Control characters, directional formatting and nested lines cannot produce terminal commands. Use the UUID for each object, never a label. Uppercase placeholders below denote values supplied by the operator.

```text
$ vibeone-chat status VO
host=local  project=VO  role=admin
agents=2  sessions=1  queued=2  active=0
$ vibeone-chat list VO
@steward  管家  codex
@AGENT  Tester  claude
SESSION  Check  [steward,AGENT]  turns=2  queued=2  pinned paused
$ vibeone-chat queue VO SESSION
1  FIRST  #1  steward  locked  "Draft"
2  SECOND  #2  AGENT    locked  "Draft"
```

Use `status` for the connected Host and project count. Use `history PROJECT SESSION [BEFORE]` or `attach PROJECT SESSION [AGENT]` for turns, steps, usage, failure state and available dispatch metadata. In writable interactive attachment, explicitly use `/send message`, `/cancel TURN`, `/pause` or `/resume`. Use `/retry` only for the pending request. Exit with `/quit`. Use `plugins list` to inspect the public staged App catalog. The catalog describes available packages and requested permissions. Operators can [verify and publish a signed catalog offline](portable-apps.md). Each App client retains review and activation controls. Never send a bearer credential to static assets or fetch executable bundles from the terminal.

## Commands

The project ID follows the command. A comma list preserves order. Use the current ordered IDs shown by `list` or `queue`. An ordinary Host mutation prints its request UUID to stderr and the affected ID to stdout on success. [Tool decisions](portable-decisions.md) have their own foreground confirmation and retry flow. After an uncertain write, prepend `--retry REQUEST_UUID` and repeat the identical request and input. Never replay a changed payload or retry automatically. Re-read state after conflicts. Older Hosts may reject newer commands or resources. Keep the existing requests intact and never simulate atomic operations through multiple sends.

| Command | Effect and guards |
| --- | --- |
| `team list`, `team PROJECT PRESET ENGINE[,ENGINE]` | List [bundled team presets](teams.md) offline or preview one new conversation and its ordered new agents. Only administrators may preview and apply with `--apply --confirm DIGEST`. No message is sent. |
| `rename PROJECT SESSION TITLE`, `pin`, `unpin`, `archive`, `restore` | The four switches take `PROJECT SESSION` only. Archiving requires an idle conversation. |
| `members PROJECT SESSION CURRENT NEW` | Compare ordered lists of 1–8 different agents. The Host protects existing history. |
| `reset PROJECT SESSION --forget-context` | Explicitly discard SDK bindings for this idle conversation. Retain the transcript. |
| `agent-new PROJECT ENGINE NAME`, `agent-edit PROJECT AGENT NAME` | Administrators supply the role on stdin. Choose `codex` or `claude` on creation. |
| `agent-remove PROJECT AGENT --confirm-remove` | Administrators can remove an unreferenced, non-fixed agent. |
| `pause PROJECT SESSION`, `resume PROJECT SESSION` | Pause waiting work or let eligible jobs run. Resuming may incur costs. |
| `cancel PROJECT TURN`, `clear PROJECT SESSION TURN_COUNT` | Cancel a turn or clear waiting work after reviewing total history count. No history deletion. |
| `dispatch PROJECT SESSION AGENTS [low\|medium\|high]` | Read one text prompt from stdin. Submit a single atomic command with 1–8 recipients. Each recipient can incur separate costs. Images require the preview UI. |
| `queue PROJECT SESSION`, `order PROJECT SESSION CURRENT NEW` | Show actual execution order or reorder the same complete set of waiting UUIDs. No active lease changes. |
| `revise PROJECT TURN` | Read a JSON object containing exact `previous` and `text` strings from stdin. Only editable, pending, single-recipient work belonging to the caller can change. |
| `library PROJECT [OFFSET]`, `document PROJECT DOCUMENT [OFFSET]` | Read pages of [private imported records](portable-library.md) on the personal Host, starting at offset zero. Imported names are unverified labels. No context, prompt or execution is created. |

### Reviewing a queue

Read the queue first. The first column is the execution position and the second is the turn ID. The quoted prompt is an exact JSON string, including escapes. To revise a row marked `editable`, copy that string into the `previous` field of a private `change.json` alongside the revised `text`. Avoid passing prompts as command arguments. Review a fresh queue before changing its full order.

```json
{"previous":"Draft\n","text":"Include the migration steps.\n"}
```

```sh
vibeone-chat queue VO "$SESSION"
vibeone-chat revise VO "$TURN" < change.json
vibeone-chat queue VO "$SESSION"
vibeone-chat order VO "$SESSION" "$FIRST,$SECOND" "$SECOND,$FIRST"
```

## Personal projects

Only the local private-directory Host advertises `personalProjects: true` in `/v1/me` to its sole administrator, `owner`. Other Hosts retain the existing `projects` and `list` behavior. Read `/v1/personal/projects` to inspect the project ID, archived state, name and revision. It excludes the fixed `VO` project. Reuse that exact revision in changes to a personal project. A stale revision or busy archive conflicts. Use a new revision after every successful change. The CLI never opens project node keys.

```text
vibeone-chat personal list
vibeone-chat personal create "Release review"
vibeone-chat personal rename PROJECT REVISION "Release checks"
vibeone-chat personal archive PROJECT REVISION
vibeone-chat personal restore PROJECT REVISION
```

Use a name of 1–120 Unicode characters, with no leading or trailing whitespace or terminal controls. Commands post one action to the same endpoint, including a request UUID. New IDs start with `P` followed by 32 lower-case hexadecimal characters. Retry only the exact same action with the same request UUID. A disposable schema with optional dispatch tables verified case-sensitive selection, owner and revision checks, stale requests and archive transitions.

## Transport and review

The default [numeric loopback connection](cli.md) uses only `CHAT_KEY_FILE`. For a server, unset that variable. Set `CHAT_ORIGIN` to the exact lower-case HTTPS origin, for example `https://chat.example.org`. Set `CHAT_SERVER_FILE` to an absolute owner-only JSON file in a private directory (0600 file, 0700 directory). Provision a separate human VibeOne key there. Keep this file outside the checkout, static files, logs and shell history. Never supply an Agent credential, execution-node key or personal owner key.

```json
{"origin":"https://chat.example.org","key":"REPLACE_WITH_A_SERVER_USER_KEY"}
```

Require the profile and environment origins to agree. Reject credentials in a URL, path, query, fragment, port zero, redirects, mixed local/server settings and credential-file links. Use [tokio-rustls](https://docs.rs/tokio-rustls/latest/tokio_rustls/) with [certificate and server name verification](https://docs.rs/rustls/latest/rustls/client/struct.ClientConfig.html), then [Hyper HTTP/1](https://hyper.rs/guides/1/client/basic/). Use [Mozilla roots](https://docs.rs/webpki-roots/latest/webpki_roots/) by default. An optional `caPem` string in the same file specifies one PEM certificate for a private issuer, replacing public trust for this profile. Always validate the server name. Never retry in plaintext or consult proxy settings. Enforce a deadline and bounded response.

## Validation

Before implementation a disposable personal Host with no execution node accepted creation, roster comparison, pin, pause and one two-member dispatch. A stale clear returned conflict. Cancelling one turn, clearing the other and resetting, archiving, restoring and resuming preserved two cancelled turns. Test message bounds, per-role denials, stale orders, invalid edits, retries, escaped output, private records, catalog isolation and old pages without dispatch metadata. Test HTTPS using synthetic credentials and an ephemeral local certificate, including wrong origin, unknown issuer, wrong name and redirect refusal. Run `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`.

## Locate a project message

Use `vibeone-chat lookup PROJECT [BEFORE_UUID] < query.txt` for [literal history search](lookup.md). With a terminal, enter a line after launching the command. Never put search text in command arguments, environment variables or the URL. Keep the optional input file and snippets private. Only the primary user's project access is used. Viewers can read. The client sends the trimmed term in a JSON POST body without a mutation UUID. It never caches, logs or repeats the query as a heading. Matching snippets can contain the term.

```text
$ vibeone-chat lookup VO
Search project messages
SESSION_UUID  #21  1700000000000  text  Review
    │ …check release notes…
    vibeone-chat history VO SESSION_UUID 22
Scanned 20 turns
Continue before TURN_UUID
```

Read up to eight empty windows per explicit request, stopping at the first set of matches or the end of history. A continuation requires the same term again and the printed turn cursor. An empty window with a continuation is inconclusive. The suggested history command uses an exclusive upper bound to include the selected turn. Sanitize controls and direction marks. Reject oversized input, unknown result sources, invalid identifiers, inconsistent counts, repeated cursors and unrelated snippets before writing anything to stdout. Ctrl-C cancels the current process.

An isolated Rust Host with no execution node returned 21 synthetic matches in two pages of 20 and 1, including a literal Chinese and mixed-case ASCII query with punctuation. A changed literal did not match and the Host rejected a mutation UUID.
