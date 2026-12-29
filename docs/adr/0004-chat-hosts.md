# 0004 · A conversation Host with multiple access points

[简体中文](0004-chat-hosts.zh-CN.md) · [Original project spaces](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md)

The [original desktop](0001-electron-shell-rust-host.md) kept work alive after a window closed. Restore its project spaces, personal and group conversations, task queue, execution history, contextual tools and App contributions. Keep the [official SDK and human decision boundaries](../../delivery/docs/adr/0002-delivery-platform.md) and [Go concurrency](../../delivery/docs/adr/0003-distributed-delivery.md). Change the product boundary of both delivery decisions. The independently runnable delivery system owns its requirements, reviews, business approvals, operations, workers and database. No delivery tables or endpoints are required for chat. Existing installations continue to run separately.

| Component | What it owns |
| --- | --- |
| Local Host | A Rust process, private loopback listener, SQLite, durable sessions and command receipts |
| Server Host | Go API replicas, shared PostgreSQL, project authorization, queue and exclusive claims |
| Access point | React in a browser, mobile viewport or Electron window. It selects a Host and presents its state. Closing an independent access point leaves its Host and jobs alone. |
| Execution node | A separate process with a configured checkout, machine credential and only the official Codex and Claude Agent SDKs. Track each SDK context per session and agent. Never substitute a different engine or context silently. |
| Extension | Explicitly installed actions and panels. Business apps have their own origins, data, identities and release cycles. An extension cannot authorize a human decision, add a model transport or read a model key. |

One contract serves both Hosts. A local conversation belongs to that local Host. Moving between clients connected to the same Host retains the conversation. Switching to a different Host does not copy data across trust boundaries. The original working tree, login state and databases stay untouched. Run conformance and UI checks on disposable data. Test failure, recovery, concurrent admission, duplicate commands, member isolation, mobile and desktop layouts, disconnection, scoped plugins and offline execution nodes. Only test doubles produce model output in verification.

The [original App SDK](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/app.ts) and [Orca](https://github.com/stablyai/orca) inform the workbench. [VS Code extension hosts](https://code.visualstudio.com/api/advanced-topics/extension-host) inform placement of extensions. Follow the [Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security) for access points and the official [Codex](https://developers.openai.com/codex/sdk/) and [Claude](https://platform.claude.com/docs/en/agent-sdk/sessions) session interfaces for the execution node.

## Packaged personal desktop

The [personal Mac app](../guides/personal-desktop.md) also supervises a private Rust Host and a separate SDK process. [Ephemeral desktop grants](../design/chat/desktop-grants.md) restrict admission to the current launch and one reviewed project. The isolated settings window owns consent. Chat and plugins receive no provider key. Quitting this app stops its own processes. Server Hosts and independent clients do not import these settings or use local logins.

## Compile boundaries

The [personal workspace decision](0005-personal-first.md) retains the original Rust plugin registry in WebAssembly for both access points. Validate that the module imports no capabilities and exports only plugin lifecycle functions. The [unified workspace decision](0006-one-workspace.md) keeps the independent [delivery planner](../../delivery/crates/client-core/) and client requirements workspace. The native personal Host runs independently of WebAssembly.
