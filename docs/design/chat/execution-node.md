# Chat execution node

[简体中文](execution-node.zh-CN.md) · [Host v1](host-v1.md) · [Decision](../../adr/0004-chat-hosts.md) · [Original work queue](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/workbench/src/state/execution.rs)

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
- Forward public answer text, token counts and short static tool or plan summaries. Exclude reasoning, raw tool arguments and output, credentials, provider errors and SDK envelopes. Only text is accepted in this contract. A future attachment needs an approved Host reference and a supported SDK input.
- Use an explicit per-engine environment. Codex uses the SDK sandbox, disabled network and search, no interactive approvals and [restricted shell inheritance](https://developers.openai.com/codex/config-reference/). Claude has a narrow built-in file-tool list and path checks. No external MCP servers, shell bridge, provider plugins or CLI fallback.

Verify offline with injected SDK boundaries and disposable directories. Exercise both engines, exact resumption, changed or missing context, cancellation while idle, failed leases, output limits, secret isolation and shutdown.
