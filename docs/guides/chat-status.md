# Chat migration status

[简体中文](chat-status.zh-CN.md) · [Architecture](../adr/0004-chat-hosts.md) · [Original desktop](https://github.com/qymlxin/VibeOne/tree/2820a8a) · [Build previews](chat-build.md)

The [desktop workspace](../../clients/desktop/README.md) adds five optional tools for multi-root files, editing, Git, terminal and Web previews. Both Hosts support [membership edits and clearing waiting turns](../design/chat/roster.md). See the [main comparison](main-parity.md) for limitations.

## Verified in the development environment

- A native Rust Host on loopback and a separate pair of Go processes on PostgreSQL expose the same [HTTP contract](../design/chat/host-v1.md). Both can run without web assets. Use different storage for each deployment. Keys in configuration identify people and nodes separately.
- The [workbench](../design/chat/workbench.md) restores projects, home, steward, agent roles, group membership, explicit @ addressing, editable handoff, command templates, Markdown, steps, cancellation, queues, pinned conversations, archives and reset. Search covers conversation titles and loaded messages. History pages contain up to 40 turns in the UI. An open tab retains drafts while switching conversations. Reloading, signing out or closing the window discards unsent drafts.
- A packaged macOS arm64 Electron window submitted to a test Rust Host. A new browser read and cancelled the same queued turn after the window closed. Chrome checks cover both Hosts, narrow dark screens, clipboard-independent file selection, keyboard navigation, permissions, ambiguous request retries, page loading, archive restoration, plugin upgrade failure and cleanup.
- The optional [execution node](../design/chat/execution-node.md) uses the official TypeScript SDKs. Tests use injected provider doubles over real Host connections. No billable live provider calls were made. Read-only is the default. A configured write-enabled node grants workspace editing to work accepted from every submitting member of its project. Use a dedicated isolated account, reviewed checkout and policy for each project.
- The user selects text for an optional [handoff App](../design/chat/intake-bridge.md). The separate delivery CLI verifies the reviewed file and posts only to the pending inbox. A person decides whether to create work. No direct browser access to the business service is required.
- [Measurements](../design/chat/load.md) cover 25,000 short cancelled turns and 48 direct readers. These results do not measure the previous requirements and Traefik workload.

## Remaining work

1. Compare against real projects with an approved test checkout, budget and official SDK credentials. Test continuation after provider updates, billable failures, edits and cancellation. There is one live lease per project. Clients poll while visible. Validate large responses, many simultaneous projects and long outages before setting capacity commitments.
2. Rehearse the [desktop v2](../design/chat/history-v2.md) or [indexed](../design/chat/history-import.md) importer on backup copies. Groups, attachments, ambiguous turns and provider state stay in the original backup. Local and server data do not sync automatically. Native mobile, direct messaging access points and automatic role orchestration remain open. The channel intake pilot runs independently.
3. Reviewed Apps execute as trusted same-origin scripts. Evaluate isolation before accepting third-party code. Existing native executables require a port. The delivery, operations and administration code remains in the repository. Complete their independent product release and permission boundaries separately. The older 0.3.1 Node.js service is available only as a separate pilot.
4. Before enterprise rollout, complete identity federation, credential rotation, audit retention and redaction, backup and restore exercises, abuse controls, recovery procedures and per-customer access review. Add user-level isolation if the organization expects private direct messages.
5. The native TLS test and the [Compose trial](../../deploy/chat/README.md) passed, the latter on GitHub Actions. Validate other operating systems, dependency redistribution, signing, notarization and updates before distribution.
