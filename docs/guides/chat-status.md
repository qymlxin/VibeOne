# Chat migration status

[简体中文](chat-status.zh-CN.md) · [Comparison with the previous main](main-parity.md) · [Architecture](../adr/0004-chat-hosts.md) · [Build previews](chat-build.md)

## What can be evaluated

- Use `npm start` with the [minimal browser install](../../README.md) to start a private Rust Host. Draft a requirement, create a conversation, restart and check the history. Model execution requires separate setup.
- In the 0.5.0 Mac app try the [project draft and editor preview](../design/chat/local-coding.md). [Opt-in write tests](../design/chat/personal-write.md) simulate native choices to check cancellation, activation, the window indicator, stopping and restart. Synthetic SDK events exercise sandbox options, path rejection, per-operation decisions and changes in access. The 0.4.0 download has read-only agents.
- [Open the Mac app](personal-desktop.md) and choose a local or remote Host. Run `npm --prefix clients/desktop run verify:personal` on Apple Silicon to check the archive and both SDK imports. This includes a synthetic remote using the usual local port, an isolated local session, write revocation, both browser modes and restart. It runs no real CLI or model turns. Previous queued work stays outside a new grant.
- Start the [macOS local web launcher](../design/chat/personal-launch.md) or use the Rust Host directly. Create a personal project and a conversation. Switch to a second browser signed in to the same Host. The queue and history follow the project. Drafts, tabs and excerpt links live only in the current window. [Optional local retention](../design/chat/personal-retain.md) excludes drafts and access keys.
- Try the [Go service](../../deploy/chat/README.md) with a dedicated PostgreSQL database. Authorize users by project. Keep the same configuration on all replicas. An agent's independent context does not make conversations private to a member.
- Evaluate the [workbench](../design/chat/continuity.md), [twelve local tools](../../clients/desktop/README.md), [eight chat Apps](../design/chat/apps.md), [terminal client](../design/chat/portable-cli.md) and [device pairing](../design/chat/devices.md) separately. An empty catalog preserves the core chat, decisions and queues. Use a private backup for [legacy records](../design/chat/portable-library.md).
- For manual or server operation configure an [official SDK node](../design/chat/node-kit.md) separately. `--doctor` checks input formats and public exports offline. `--check` also checks the configured directories and can create private state. Starting a live node can process previously queued work. Review pending turns first. Each project has a single active lease. A write-enabled node can modify the assigned workspace for authorized project users.
- Exercise [requirements](requirements.md) across saves, reloads, read-only access, conflicts, restoration, participant selection and exports. Saved requirements must survive a desktop restart. Check the CSV importer, JSON preview and independent workspace separately.
- A person may export [one reviewed passage](../design/chat/selection.md) to a local file, then use [chat-intake](../design/chat/intake-bridge.md) independently. The separate delivery inbox requires human review. Chat works without delivery services.

## Reproduce the checks

| Command                                                 | Evidence                                                                                                                                                                                               |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run check`                                         | Workspace type checks, build and tests including the SDK import policy.                                                                                                                                |
| `sh scripts/chat-check.sh`                              | Rust formatting, Clippy, tests, Go checks with the race detector, and offline App syntax validation. Use disposable PostgreSQL only.                                                                   |
| `npm run verify:chat`                                   | HTTP contracts, official SDK doubles, a real browser, local Rust and two Go replicas. Includes recovery, permissions, device revocation, catalogs and keyboard and compact layouts.                    |
| `npm run desktop:test`                                  | Desktop unit checks, temporary files and Git repositories, terminals, isolated browser and a Rust-to-Electron scenario. Native approvals and tray actions use stand-ins.                               |
| `npm run verify:chat:load -- --size 25000 --clients 48` | [Recorded read test](../design/chat/load.md). All 2,688 requests completed on loopback, including warm-up. The short canceled messages do not represent the older requirements service behind Traefik. |
| `npm run package:chat` and `npm run desktop:personal`   | [Archive contents and packaged-client steps](chat-build.md). The [chat workflow](../../.github/workflows/chat.yml) also tests the container deployment.                                                |

## Release boundaries

There were no live model charges, login-state imports or runs against customer systems. Validate both providers using dedicated authorized credentials and a capped test project. Cover resumption after upgrades, edit policy, billing failures, interruption and cancellation. Never import another tool's login state or replace the official runtime.

The device QR and narrow layouts were exercised in browsers. Physical devices, real corporate network access, background reliability and native mobile packages need separate acceptance. Test actual legacy data only on approved copies. A personal tray badge can miss short transitions between refreshes.

The Mac apps use ad hoc signatures. They lack Developer ID signing, Apple notarization and an upgrade service. Distribution jobs run only after a milestone version increase passes verification. The [separate delivery module](../../delivery/README.md) retains full ticketing and operations. See the [product boundary](../adr/0006-one-workspace.md).
