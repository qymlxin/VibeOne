# VibeOne · Project conversations

[简体中文](README.zh-CN.md) · [Architecture](docs/adr/0004-chat-hosts.md) · [Migration checklist](docs/guides/main-parity.md) · [Build previews](docs/guides/chat-build.md) · [Project memory](MEMORY.md)

Plan a change with a project steward, ask an engineer to propose a patch and send a reviewer the passage you selected. The Host preserves the queue and history while you move between the browser, desktop and terminal. Each agent keeps its own context. Connecting to a different Host does not copy data.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-workbench-dark.png">
  <img src="docs/images/chat-workbench.png" alt="A synthetic release review showing conversation tabs, a routing change and a draft addressed to another agent">
</picture>

| Component | How it runs |
| --- | --- |
| Personal Host | [Rust and SQLite](docs/design/chat/local-host.md) on loopback. The native process serves the UI without a separate database server, Node.js or a model installation. |
| Team Host | [Go replicas and PostgreSQL](docs/design/chat/server-host.md) share project receipts, history and execution leases. Use the [NGINX and TLS deployment](deploy/chat/README.md). |
| Clients | [React](docs/design/chat/continuity.md), [Electron](clients/desktop/README.md), [Rust CLI](docs/design/chat/cli.md) and [short-lived read-only device pairing](docs/design/chat/devices.md). They use the same [Host API](docs/design/chat/host-v1.md). |
| Execution | A separate [TypeScript node](deploy/chat/node-kit/README.md) uses only the official Codex SDK and Claude Agent SDK. No ACP, login extraction, account pooling or substitute model transport. Manual and server Hosts can queue work offline. The personal app requires an active local grant to send. |
| Extensions | [Eight optional chat Apps](docs/design/chat/apps.md) and [twelve local desktop tools](clients/desktop/README.md). Review the source and permissions before activating each App. Business services remain separate. |

## Personal desktop for Apple Silicon

Download **VibeOne-personal-mac.zip** from [Release 0.4.0](https://github.com/qymlxin/VibeOne/releases/tag/v0.4.0). [Verify and open VibeOne.app](docs/guides/personal-desktop.md). The app starts its own Rust Host and checks for both tools. Confirm a project to use the official Codex runtime's default local authentication. Claude Code requires the optional SDK and your developer API key for this activation. No VibeOne key entry, external Node.js or server setup is needed.

This preview uses ad hoc signatures and has no Apple notarization. Device policy can block it. Review your local configuration, tools and working directory before sending. Agent usage may incur charges.

## Try chat from source

For a throwaway project, start from the root with Node.js 22.18+, npm 10, a C toolchain and Rust managed by rustup.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run demo:chat
```

Open the printed loopback URL. Use the key in the temporary file shown by the launcher. No execution node starts. Press Ctrl+C to delete the demo data. For the server demo, install Go 1.26 and PostgreSQL 16 tools, set `PG_BIN` to their bin directory when needed and run `npm run demo:chat:server`.

1. Create a conversation or [team](docs/design/chat/team-editor.md). Pick a recipient with @ or confirm an ordered dispatch to multiple roles. Each role uses a separate turn. A one-agent conversation is visible to the project's authorized members.
2. Check the queue before starting the [execution node](docs/design/chat/node-setup.md). Pending work may incur charges. Each project has one active execution lease. [Claude questions and file confirmations](docs/design/chat/decisions.md) require explicit operator configuration.
3. Use [tabs and reference reading](docs/design/chat/parallel.md), [search](docs/design/chat/lookup.md) and [reviewed excerpts](docs/design/chat/excerpts.md) to compare proposals. [Local intake files](docs/design/chat/intake-bridge.md) provide an optional handoff to a separate system.

## Desktop and migration

For a browser or operator-managed node, choose the [manual macOS ZIP](docs/design/chat/personal-launch.md) or initialize a [private Host directory](docs/design/chat/local-host.md). In the workspace edition press Cmd/Ctrl J. Select local project roots and enable only the tools needed for files, Git, terminal, preview or review. The node's [execution directory](docs/design/chat/session-roots.md) is configured separately. Use the [opt-in local storage launcher](docs/design/chat/personal-retain.md) only on a private Mac.

Keep legacy backups separate. [Compare features](docs/guides/main-parity.md) before importing. See [verification and release boundaries](docs/guides/chat-status.md) and the [48-reader measurement](docs/design/chat/load.md).

## Independent delivery projects

[Pilot scope](docs/guides/release-0.3.md) · [Verification](docs/guides/release-0.3-verification.md) · [Delivery design](docs/design/delivery/product.md)

Bring chat messages and issues into a shared requirement. Review the design, split implementation work, verify a release and connect production incidents back to the original request. Companies host their own instance and use their own credentials. Coding runs are limited to the official Codex SDK and Claude Agent SDK.

![A requirement with acceptance criteria, tasks, sources and delivery stages](docs/images/workspace.png)

## Distributed preview

[Try the local demo](docs/guides/cluster-demo.md) · [Run two replicas](docs/guides/cluster-deploy.md) · [Extension lifecycle](docs/design/delivery/cluster-plugins.md) · [Capacity results](docs/guides/cluster-capacity.md)

The React browser runs a single-threaded Rust WebAssembly core for dependency checks and plugin generations. Go API replicas share sessions and transactions in PostgreSQL. Separate Go workers send signed project events. Each company runs an isolated deployment. The [three optional Apps](examples/cluster-plugins/) provide delivery checks, task dependency analysis and read-only review advice. The API and event workers run without Node.js. Frontend builds and the optional isolated official SDK runner use Node.js.

This profile covers intake via manual entry, CloudEvents or GitHub, task planning, independent reviews, acceptance evidence and one manual verification environment. The 0.3.1 pilot below retains the broader channel and operations integrations. Keep the databases separate. There is no production migration from SQLite in this preview.

[Plugin center screenshot](docs/images/cluster-plugins.png) · [Review panel screenshot](docs/images/cluster-review.png)

## 0.3.1 delivery pilot demo

[Walk through a weekly report in 17 steps](docs/guides/walkthrough.md) · [Compare first and sustained requests behind NGINX and Traefik](docs/guides/capacity-0.3.md)

Use Node.js 22.18+ and npm 10. From the project root run the following.

```sh
npm ci
npm run demo
```

Open [the workspace](http://127.0.0.1:4317/). The loopback demo signs in automatically and needs no external account. Its projects are samples. Keep private data out of the demo.

- Combine a customer request and a support ticket in [the inbox](http://127.0.0.1:4317/#/VO/inbox) or [try the sample CSV](docs/guides/ticket-imports.md).
- Resolve the equal-price ordering question in [VO-123](http://127.0.0.1:4317/#/VO/work/VO-123/overview) and inspect the decision history.
- Verify a two-page replenishment prototype in [VO-125](http://127.0.0.1:4317/#/VO/work/VO-125/design).
- Compare the returned checkout design with its resubmission in [VO-127](http://127.0.0.1:4317/#/VO/work/VO-127/design). Open **对比方案**, then see code review in [VO-126](http://127.0.0.1:4317/#/VO/work/VO-126/design).
- Record acceptance results in [VO-124](http://127.0.0.1:4317/#/VO/work/VO-124/overview) and verify a downloaded delivery snapshot in [VO-120](http://127.0.0.1:4317/#/VO/work/VO-120/delivery).
- Inspect [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/tasks) for dependencies and handoffs, then see the observation gate in [VO-121](http://127.0.0.1:4317/#/VO/work/VO-121/delivery).
- Follow the slow export incident in [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) and check the [notification queue](http://127.0.0.1:4317/#/VO/notifications). Use the [installer](http://127.0.0.1:4317/#/VO/install) to preview a private deployment.

## 0.3.1 enterprise pilot

Use the new instance wizard in [Integrations](http://127.0.0.1:4317/#/VO/integrations) to choose roles, review policies and service options for a new company. Preview the downloaded credential-free file on the installation machine. A [six-person example](deploy/examples/company.setup.json) is also available.

| Guide | What to set up |
| --- | --- |
| [Pilot package](docs/guides/pilot.md) | Source, offline UI study, API contracts, dependency inventories and an optional Docker image. |
| [Install and sign in](docs/guides/install.md) | Company instance, project access, six human roles, OIDC and personal keys. |
| [Run on Linux](docs/guides/host-install.md) | systemd or PM2 for the workspace, service account maintenance and [NGINX or Traefik HTTPS](docs/guides/host-proxy.md). |
| [Deliver a requirement](docs/guides/workflow.md) | Nine stages, ten AI roles, versioned prototypes, task evidence, reviews and isolated coding workers. |
| [Review design changes](docs/guides/design-comparison.md) | [Findings](docs/guides/review-threads.md), [criterion coverage](docs/guides/criteria-map.md), [workload](docs/guides/iteration-workload.md) and [handoff](docs/guides/ownership-handover.md). |
| [Prepare a code review](docs/guides/review.md) | Verified patch replay and optional GitHub or GitLab drafts on a separate review host. |
| [Connect project services](docs/guides/connections.md) | Private configuration plans, credentials, activation history and rollback. |
| [Integrate channels](docs/guides/integration.md) | Feishu, DingTalk, [WeCom](docs/guides/wecom-intake.md), GitHub, GitLab Issues, [Jira Cloud visibility checks](docs/guides/jira-visibility.md), CloudEvents, CDEvents builds and signed receipts. |
| [Intake drafts](docs/guides/intake-drafts.md) | Optional Ark, Bailian or company HTTPS drafting service. Review [source replies](docs/guides/source-replies.md) and [Feishu questions](docs/guides/feishu-questions.md) before adoption or sending. |
| [Kubernetes releases](docs/guides/kubernetes.md) | Optional isolated receiver, approved digests, live verification and independently approved rollback. |
| [Host and gateway releases](docs/guides/runtimes.md) | Docker, Podman, Compose, Swarm, PM2, systemd, Supervisor and weighted routing with NGINX, Traefik, Caddy or HAProxy. |
| [Deploy and operate](docs/guides/operations.md) | Compose and Kubernetes, fourteen resource types, scheduled checks, Prometheus, incidents, recovery and rollback. |
| [Respond to incidents](docs/guides/incident-review.md) | Acknowledgement, handoff, recovery, postmortem, corrective work and [on-call metrics](docs/guides/response-metrics.md). |
| [Verify delivery](docs/guides/offline-acceptance.md) | Sixteen local checks, private evidence references, unresolved items, [SDK acceptance](docs/guides/sdk-acceptance.md) and [volume recovery](docs/guides/claim-recovery.md). |
| [Extension SDK](packages/plugin-sdk/README.md) | Signed event receivers, ticket envelopes, build and deployment helpers. |

Use one instance per company with a single SQLite writer. Keep workers, vendor credentials and production deployment authority separate. A customer pipeline or a separately authorized receiver applies the approved change. A human approves each gate. Operators need a verified result and fresh observations to close a delivery. The current UI is in Simplified Chinese.

## Verify the delivery pilot

```sh
npm run check
npm run verify:integrations
npx playwright install chromium
VIBEONE_BROWSER=chromium npm run test:ui
```

The integration exercise uses temporary loopback endpoints and a simulated pipeline. An offline Kubernetes check and exercises with real Prometheus, Alertmanager, PostgreSQL, MySQL, Redis, Elasticsearch, OpenSearch, Tempo, node_exporter and Loki are described in [operations](docs/guides/operations.md). See [all designs](docs/README.md) and [research](docs/design/delivery/research.md).

## Legacy desktop history

Keep the [original source at 2820a8a](https://github.com/qymlxin/VibeOne/tree/2820a8a) and use backup copies with the [desktop v2](docs/design/chat/history-v2.md) or [indexed](docs/design/chat/history-import.md) importer. Eligible standalone conversations become paused archives. The [personal library](docs/design/chat/portable-library.md) can retain supported group and individual transcripts as read-only documents. Provider sessions and login state stay out of the migration. Port old executable plugins through the reviewed App SDK.
