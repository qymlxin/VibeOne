# VibeOne · Requirements, delivery and operations

[简体中文](README.zh-CN.md) · [Documentation](docs/README.md) · [Glossary](GLOSSARY.md) · [Installation and storage](docs/guides/install.md)

These optional tools run independently of desktop and browser conversations. In a source checkout, run `cd delivery` first. In an extracted delivery source archive, enter `VibeOne/`. Use that directory for the commands and paths below.

Both npm locks, Helm charts and historical verification records retain the `0.3.1` delivery format for existing installations. This version is independent of the desktop release. Back up the local Host, delivery SQLite and delivery PostgreSQL data separately. They do not synchronize. Import only reviewed text and keep credentials and human approvals separate.

## From a request to deployment

[Pilot scope](docs/guides/release-0.3.md) · [Verification](docs/guides/release-0.3-verification.md) · [Delivery design](docs/design/delivery/product.md)

Bring chat messages and issues into a shared requirement. Review the design, split implementation work, verify a release and connect production incidents back to the original request. Companies host their own instance and use their own credentials. Coding runs are limited to the official Codex SDK and Claude Agent SDK.

![A requirement with acceptance criteria, tasks, sources and delivery stages](docs/images/workspace.png)

## Concurrent service with Go and PostgreSQL

[Try the local demo](docs/guides/cluster-demo.md) · [Run two replicas](docs/guides/cluster-deploy.md) · [Extension lifecycle](docs/design/delivery/cluster-plugins.md) · [Capacity results](docs/guides/cluster-capacity.md)

The React browser runs a single-threaded Rust WebAssembly core for dependency checks and plugin generations. Go API replicas share sessions and transactions in PostgreSQL. Separate Go workers send signed project events. Each company runs an isolated deployment. The [three optional Apps](examples/cluster-plugins/) provide delivery checks, task dependency analysis and read-only review advice. The API and event workers run without Node.js. Frontend builds and the optional isolated official SDK runner use Node.js.

The Go service covers intake via manual entry, CloudEvents or GitHub, task planning, independent reviews, acceptance evidence and one manual verification environment. The SQLite service below retains the broader channel and operations integrations. Keep the databases separate. There is no production migration from SQLite in this preview.

[Plugin center screenshot](docs/images/cluster-plugins.png) · [Review panel screenshot](docs/images/cluster-review.png)

## Local demo with SQLite

[Walk through a weekly report in 17 steps](docs/guides/walkthrough.md) · [Compare first and sustained requests behind NGINX and Traefik](docs/guides/capacity-0.3.md)

Use Node.js 22.18+ and npm 10. Run the following in the delivery directory.

```sh
npm ci --ignore-scripts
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

## Configure a private installation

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

## Verify the tools

```sh
npm run check
npm run verify:integrations
npx playwright install chromium
VIBEONE_BROWSER=chromium npm run test:ui
```

The integration exercise uses temporary loopback endpoints and a simulated pipeline. An offline Kubernetes check and exercises with real Prometheus, Alertmanager, PostgreSQL, MySQL, Redis, Elasticsearch, OpenSearch, Tempo, node_exporter and Loki are described in [operations](docs/guides/operations.md). See [all designs](docs/README.md) and [research](docs/design/delivery/research.md).
