# Chat execution node

[简体中文](execution-node.zh-CN.md) · [Host v1](host-v1.md) · [Decision](../../adr/0004-chat-hosts.md) · [Original work queue](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/workbench/src/state/execution.rs)

This document describes operator-managed nodes. The [personal desktop](personal-quickstart.md) uses the same SDK adapters under [temporary desktop grants](desktop-grants.md). It does not load this environment, permit edits or accept old queued turns.

## Placement and ownership

One separate execution process pulls a turn from one project on a Rust or Go Host. The Host owns the queue, authorization, cancellation and transcript. The node owns the working directory, SDK credentials and private session files. Browser windows, desktop windows and App extensions cannot supply those settings. Closing a window has no effect. Stopping a node leaves new turns queued. No delivery service or UI change is required.

Use Node.js 22.18+ with the locked runner dependencies. Run `node --experimental-strip-types apps/runner/chat/main.ts --check` to check local settings without polling or starting an SDK. Omit `--check` to serve. Live work can incur provider charges.

| Environment                           | Purpose                                                                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `CHAT_ORIGIN`, `CHAT_PROJECT`         | Exact HTTPS Host origin or loopback HTTP origin, and project ID                                                                  |
| `CHAT_INSTANCE`, `CHAT_NODE`          | Stable machine name and the project's separate node key. Keep the same name and private storage across restarts.                 |
| `CHAT_WORKSPACE`                      | Absolute dedicated working directory with no secrets, links or local provider configuration. Use a Git checkout for Codex        |
| `CHAT_STATE`                          | Private absolute directory outside the workspace. Restrict to the node account. Protect and back up SDK state as sensitive data. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Configure at least one. Offer only configured engines. Never share a key between purposes.                                       |
| `CHAT_EDIT`                           | Read-only by default. Only `1` authorizes edits to this node's workspace for every accepted project turn.                        |

Use an isolated OS account or container per project with a reviewed checkout, restricted outbound access and no host credentials, database or privileged sockets. Local checks and SDK permissions cannot isolate unrelated files visible to the process. Supply credentials through the service manager. Never put them in the checkout, a user message or command-line arguments.

## A single attempt

- Poll and report only to the configured Host, refusing redirects. Check a lease with a heartbeat before any model work. Send bounded cumulative answer and step snapshots during streaming and while the SDK is quiet. Abort on cancellation, shutdown or lost authority. Do not rerun a turn after a failed acknowledgement. The Host recovers expired leases.
- Use [Codex startThread, resumeThread and runStreamed](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) and the [Claude Agent SDK session API](https://platform.claude.com/docs/en/agent-sdk/sessions) with [partial messages](https://platform.claude.com/docs/en/agent-sdk/streaming-output). Keep each SDK home bound to origin, project, instance, workspace, edit policy, session, agent, engine and context. A fresh turn without context gets a new private home. Reset leaves earlier SDK files private and unreachable from the new conversation. Missing state or a changed SDK identifier fails the turn with `context_error`. Never silently start over, switch providers or use an alternate transport.
- Forward public answer text, token counts and short static tool or plan summaries. Exclude reasoning, raw tool arguments and output, credentials, provider errors and SDK envelopes. The [input contract](operations.md) accepts text, explicitly selected effort and up to two normalized JPEGs. Files used by Codex are private temporary copies. Claude receives documented image blocks.
- Use an explicit per-engine environment. Codex uses the SDK sandbox, disabled network and search, no interactive approvals and [restricted shell inheritance](https://developers.openai.com/codex/config-reference/). Claude has a narrow built-in file-tool list and path checks. No external MCP servers, shell bridge, provider plugins or CLI fallback.

Verify offline with injected SDK boundaries and disposable directories. Exercise both engines, exact resumption, changed or missing context, cancellation while idle, failed leases, output limits, secret isolation and shutdown.

## Configuration and user decisions

Use the [separate source kit](node-kit.md) or the repository checkout. Run [`--doctor`](node-doctor.md) for offline environment format and public SDK export checks, then `--check` to validate the configured workspace and state. Neither proves account access. The [workbench guide](node-setup.md) shows only configuration names, a project ID, address and static command.

- `CHAT_SESSION_ROOTS` can [pin a conversation](session-roots.md) to one reviewed directory. An Electron selection cannot change it.
- `CHAT_INTERACTIVE=1` enables [Claude decision callbacks](decisions.md). File actions also require `CHAT_EDIT=1`. With interactive mode off, explicitly enabled editing is a project-wide operator grant. Leave it off if every change needs review. Codex has no interactive approval route here.
- The [official adapter tests](../../../scripts/chat-node-contract.mjs) and [decision fixtures](../../../scripts/chat-prompts.mjs) use synthetic sessions. They never require provider login or live requests.
