# 0005 · Local development for one person

[简体中文](0005-personal-first.zh-CN.md) · [Host boundary](0004-chat-hosts.md) · [Workspace design](../design/chat/local-coding.md)

## Decision

Prioritize one developer reading code, drafting requirements, editing files, inspecting Git changes, running a terminal and checking results locally. Keep the four bars and existing personal data layout. The user interface, session service and code execution have separate authority.

- The React web app and Electron are access points. The Rust personal Host owns loopback access, SQLite, queues, receipts and authorization. The browser launcher uses a separate persistent directory. The personal desktop continues to supervise its Host and SDK worker. Neither path needs Go, PostgreSQL, containers or an enterprise installation.
- For multiple devices an operator can deploy the Go chat Host and PostgreSQL separately. Keep Host v1, browser access, the Rust CLI, two-replica checks and expiring read-only device grants. Separate Hosts keep separate data, authorization and SDK state. Account sharing, cross-database sync and a native phone app are outside this phase.
- Optional Apps extend requirement drafts, external tools and personal tasks. Keep the client registry, lifecycle, explicit capabilities and generic event helpers. Terminal, file and Git tools are enabled per project and release resources on disable. Reviewed excerpts can become CloudEvents files. The external receiver command is a separate install. Reading history and writing drafts work with no plugins, models or external services.
- Coding agents use only the official Codex SDK and Claude Agent SDK. Keep personal and standalone node settings separate. Never inspect provider credential or session files, relay subscriptions, share accounts, replace runtimes, emulate protocols or add model transports through plugins.

## Former scope and recovery

[ADR 0006](0006-one-workspace.md) supersedes this section. Keep delivery as an optional tool in the same product. The original decision follows for context.

Retain ADR 0004's two Hosts. Suspend the [0002 enterprise pilot](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0002-delivery-platform.md) and [0003 distributed delivery product](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0003-distributed-delivery.md). Remove ticket backends, approvals, production operations, deployers, gateways, commercial features and their delivery tests and packaging from the active tree and dependency graph. Keep deployment and access control for the independent chat service.

The last complete snapshot is [v0.4.0](https://github.com/qymlxin/VibeOne/tree/v0.4.0) (`b1153846829f51893e129725b3aa81b8940be717`). To resume delivery as a separate project, run `git worktree add --detach ../VibeOne-delivery-reference v0.4.0` with a fresh destination. Recover its code, locks, docs and matching tests together. Define interfaces and data migration, verify with sanitized copies and connect through separate services and Apps. This change leaves local data, enterprise databases and Git history intact. Existing deployments continue on their own version.

## Builds and versions

Ordinary commits run checks, tests and the builds needed for them. Distribution archives are reserved for intentionally versioned, verified user-facing milestones. Compare `clients/desktop/package.json` and its sibling lockfile. Package after checks on main only when the desktop version increases relative to the pre-push revision. Root workspace versions do not trigger desktop releases. No automatic tag or public release. Existing releases stay intact.

## Evidence and checks

References include [Orca access points](https://github.com/stablyai/orca), [VS Code extension hosts](https://code.visualstudio.com/api/advanced-topics/extension-host), [GitHub job outputs](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context) and [the existing Mira layout review](../design/chat/continuity.md). Reuse interaction and boundary ideas only.

Verify local startup, restart, empty catalogs, failed plugin updates, SDK restrictions, terminal and Git in a clean checkout. Verify Go replicas and read-only pairing separately. Exercise unchanged pushes, PRs, increases, downgrades, inconsistent locks and missing baselines. Fail closed when the baseline is unknown.
