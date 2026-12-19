# VibeOne · Requirement delivery

[简体中文](README.zh-CN.md) · [Product design](docs/design/delivery/product.md) · [Decision record](docs/adr/0002-delivery-platform.md) · [Project memory](MEMORY.md)

Bring chat messages and issues into a shared requirement. Review the design, split implementation work, verify a release and connect production incidents back to the original request. Companies host their own instance and use their own credentials. Coding runs are limited to the official Codex SDK and Claude Agent SDK.

![A requirement with acceptance criteria, tasks, sources and delivery stages](docs/images/workspace.png)

## Run locally

Use Node.js 22.18+ and npm 10. From the project root run the following.

```sh
npm ci
npm run demo
```

Open [the workspace](http://127.0.0.1:4317/). The loopback demo signs in automatically and needs no external account. Its projects are samples. Keep private data out of the demo.

- Combine a customer request and a support ticket in [the inbox](http://127.0.0.1:4317/#/VO/inbox) or [try the sample CSV](docs/guides/ticket-imports.md).
- Resolve the equal-price ordering question in [VO-123](http://127.0.0.1:4317/#/VO/work/VO-123/overview) and inspect the decision history.
- Verify a two-page replenishment prototype in [VO-125](http://127.0.0.1:4317/#/VO/work/VO-125/design).
- Record acceptance results in [VO-124](http://127.0.0.1:4317/#/VO/work/VO-124/overview) and verify a downloaded delivery snapshot in [VO-120](http://127.0.0.1:4317/#/VO/work/VO-120/delivery).
- Inspect [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/tasks) for dependencies and handoffs, then see the observation gate in [VO-121](http://127.0.0.1:4317/#/VO/work/VO-121/delivery).

## Enterprise pilot

Use the new instance wizard in [Integrations](http://127.0.0.1:4317/#/VO/integrations) to choose roles, review policies and service options for a new company. Preview the downloaded credential-free file on the installation machine. A [six-person example](deploy/examples/company.setup.json) is also available.

| Guide | What to set up |
| --- | --- |
| [Pilot package](docs/guides/pilot.md) | Source, offline UI study, API contracts, dependency inventories and an optional Docker image. |
| [Install and sign in](docs/guides/install.md) | Company instance, project access, six human roles, OIDC and personal keys. |
| [Deliver a requirement](docs/guides/workflow.md) | Nine stages, ten AI roles, versioned prototypes, task evidence, reviews and isolated coding workers. |
| [Prepare a code review](docs/guides/review.md) | Verified patch replay and optional GitHub or GitLab drafts on a separate review host. |
| [Connect project services](docs/guides/connections.md) | Private configuration plans, credentials, activation history and rollback. |
| [Integrate channels](docs/guides/integration.md) | Feishu, DingTalk, GitHub, GitLab Issues and Jira Cloud, CloudEvents, optional Ark or Bailian intake drafts, CDEvents builds and signed pipeline receipts. |
| [Kubernetes releases](docs/guides/kubernetes.md) | Optional isolated receiver, approved digests, live verification and independently approved rollback. |
| [Host and gateway releases](docs/guides/runtimes.md) | Docker, Podman, Compose, Swarm, PM2, systemd, Supervisor and weighted routing with NGINX, Traefik, Caddy or HAProxy. |
| [Deploy and operate](docs/guides/operations.md) | Compose and Kubernetes, eleven resource types, scheduled checks, Prometheus, incidents, recovery and rollback. |
| [Extension SDK](packages/plugin-sdk/README.md) | Signed event receivers, ticket envelopes, build and deployment helpers. |

Use one instance per company with a single SQLite writer. Keep workers, vendor credentials and production deployment authority separate. The service delegates deployment to the customer’s own pipeline. A human approves each gate. Operators need a verified result and fresh observations to close a delivery. The current UI is in Simplified Chinese.

## Verify locally

```sh
npm run check
npm run verify:integrations
npx playwright install chromium
VIBEONE_BROWSER=chromium npm run test:ui
```

The integration exercise uses temporary loopback endpoints and a simulated pipeline. An offline Kubernetes check and exercises with real Prometheus, Alertmanager, PostgreSQL, MySQL, Redis, Elasticsearch, OpenSearch, Tempo, node_exporter and Loki are described in [operations](docs/guides/operations.md). See [all designs](docs/README.md) and [research](docs/design/delivery/research.md).

## Moving from the desktop

This branch replaces the conversation-first desktop, its local execution bridges and native packaging with a web workspace, service and isolated runner. The last desktop source remains at [2820a8a](https://github.com/qymlxin/VibeOne/tree/2820a8a). Historical documentation under `docs/archive` describes that version. Keep desktop data separate. There is no automatic import, shared token store or downgrade migration. Existing plugin executables cannot be loaded into the delivery service.
