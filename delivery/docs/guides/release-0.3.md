# VibeOne 0.3.1 · Release scope and open acceptance work

[简体中文](release-0.3.zh-CN.md) · [Release verification results](release-0.3-verification.md) · [Component review](distribution-review.md) · [Package verification](pilot.md) · [Installation](install.md) · [Site acceptance](offline-acceptance.md) · [Support diagnostics](support.md)

Use this version for an independently hosted company workspace. Each company has a separate service, database, credentials and storage. Members can switch between authorized projects within their company. One process writes to the local SQLite database. The interface is in Simplified Chinese. The offline installer and interactive study are separate from the live, authenticated application.

## Changes in 0.3.1

Choose 0.3.1 for a new evaluation. Keep 0.3.0 images out of production distribution. Their global npm installation included dependencies matching published advisories. Both the application dependencies and the contents of the final image need review. See the [runtime change](../design/delivery/distribution.md). The new service stage takes the official Node executable and entrypoint without npm, npx, Corepack or Yarn. Package installation belongs on the builder. The independent coding worker still uses approved SDK packages.

The database remains at schema 6. Rehearse replacement using a verified backup and the exact new image, including in installations already on 0.3.0. Keep only one writer. Verify the revision, both file digests and [the imported image](image-verification.md) separately for each platform. Reconcile the acceptance evidence with the customer. The new verifier can bind the [exact record and agreed exclusions](offline-acceptance.md) and independently check an authorized reviewer signature. Never reuse the earlier release fingerprint or imply the customer signed this build.

## Test a representative delivery

1. Combine a message and an issue in the [inbox](http://127.0.0.1:4317/#/VO/inbox). Check deduplication, source permissions and redaction. Optional [Ark, Bailian or enterprise HTTPS assistance](intake-drafts.md) produces an editable draft. A person confirms what leaves the instance and what becomes a requirement.

2. Assign an owner, agree on acceptance criteria, [schedule work](iterations.md), split dependencies and check coverage. Use [VO-127](http://127.0.0.1:4317/#/VO/work/VO-127/design) to compare a returned design and its resubmission. Inspect [open review findings](review-threads.md), eligible reviewers and prototype verification before approving.

3. Use the [isolated worker](worker-service.md) to run the selected role sequence, inspect proposed changes and verify the patch before preparing a [review draft](review.md). Ten AI roles share two official coding integrations, `@openai/codex-sdk` and `@anthropic-ai/claude-agent-sdk` for Claude Code. A failed step stops the sequence. No ACP, fallback transport or automatic provider switch. Human reviews and release approvals still apply.

4. Check each criterion, build evidence, approved immutable version and rollback target. A separate pipeline or receiver executes a signed request. Verify callbacks and the [business checks](business-checks.md) before closing. For incidents, use [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) to review ownership, handoff, recovery and [corrective work](incident-review.md).

## What the isolated exercises cover

| Area | Evidence and scope |
| --- | --- |
| Intake | Signed fixtures and local services for [channel intake](integration.md), [WeCom](wecom-intake.md), ticket import, replay, review, consent and [reply handling](source-replies.md). Separate visibility rules apply to Jira, Feishu, GitHub and GitLab. |
| Delivery | Nine stages from clarification through closure. Official SDK loading, request boundaries, cancellation, role handoff and isolated Git work with synthetic data. [Paid SDK acceptance](sdk-acceptance.md) is separate. |
| Customer application | Real isolated [Kubernetes Deployment](k3s-deployment-lab.md), [Docker, Compose, Podman, Swarm, PM2, systemd and Supervisor](runtimes.md) targets. NGINX, Traefik, Caddy and HAProxy exercised with weighted traffic, multiple routes, prefix handling and rollback. |
| Operations | [Fourteen resource types](operations.md) cover HTTP, DNS, TLS, Kubernetes deployments and objects, managed runtimes, search, Tempo, Prometheus, Loki, PostgreSQL, MySQL, Redis and Node Exporter. Use configured checks and [incident metrics](response-metrics.md). Search supports Elasticsearch and OpenSearch. |
| Platform | Linux [systemd and PM2](host-install.md) with [NGINX and Traefik](host-proxy.md), Compose, Kubernetes and Helm. Isolated K3s exercises covered persistence, TLS entry points and [volume recovery](claim-recovery.md). Tests used a single-node laboratory with a local volume. |
| Identity and support | Local invitations, project permissions, OIDC with a private test issuer, [audit export](audit.md), support reports and restore exercises. The original 0.2.0 source was exercised across the schema 4 to 6 upgrade. |

## Upgrade decisions before switching traffic

- Stop writes, preserve configuration, credentials, audit position and a verified backup. Test the [upgrade and reversal](operations.md) on a separate copy. Reversal restores the pre-upgrade data and reconciles later writes. Older software must never open a migrated live database.

- Preflight each [Jira Cloud route](jira-visibility.md). Matched issue creation now requires explicit JSON null in `issue.fields.security`. Missing data returns `422 jira_security_missing`. If visibility cannot be established, use a separately approved import of permitted fields. Do not manufacture missing permissions.

- Regenerate the NGINX site for explicit `:443` clients and check host and origin rejection. Recheck Linux service access after configuration changes and reversions. New Compose journal checkpoints allow [confirmed pre-submission recovery](runtimes.md). Keep interruption cases without sufficient evidence under investigation.

- Review in-progress evidence that consists solely of invisible characters. Repeat the test or return the requirement where needed. New requests reject invalid proof text. Historical approvals remain unchanged.

## Open work before accepting a customer installation

Record each enabled option against a named environment and the exact build using the [sixteen site checks](offline-acceptance.md). Keep customer evidence and open issues outside the verified package. A generic rehearsal or a completed checklist without its supporting evidence cannot establish production approval.

| When | Responsible party | Outstanding evidence |
| --- | --- | --- |
| Before external distribution | Publisher and security owner | Review source and dependency distribution rights, image and host vulnerability findings, incident support, retention and service commitments. Approve the release revision, signer and independent trust channel. Packages are unsigned until the authorized publisher signs. |
| Before enabling intake | Customer integration owner | In the selected Feishu, DingTalk, WeCom, GitHub, GitLab or Jira sandbox, verify audience, signed intake, duplicates, withdrawal policy and only the reply modes available for that source. Verify draft redaction, service retention and charge limits with the selected provider. |
| Before enabling coding | Customer engineering owner | Use dedicated approved credentials and a spending limit for one live test of each selected official SDK. Review cancellation, repository boundaries, output, patch and the actual review route. Never use personal session credentials or a transport fallback. |
| Before production access | Customer operations and identity owners | Validate real DNS and TLS, identity deprovisioning, least privilege, audit export, production-like capacity and storage fencing. Exercise a staged application deployment, alert, failure, rollback and backup restore on an approved isolated target. Record acceptable downtime and data loss, then compare measured results. |
| Before sign-off | Business and delivery owners | Complete a representative request with real reviewers and approved test data. Name an owner and due date for unresolved items. Record exclusions explicitly and verify evidence references before closing. |

## Product boundaries to include in proposals

A shared multi-tenant SaaS control plane, multi-writer database, automatic cross-region failover, commercial licensing server, subscription billing and a multilingual runtime UI are outside this build. Existing commercial contracts and customer infrastructure supply those services where applicable. The supported private deployment can operate without them. Additional runtime adapters require an explicit contract and a separate integration exercise.

The plugin SDK exchanges signed events. The retired desktop executable plugins, desktop data migration, arbitrary remote shell access from the browser and unapproved autonomous releases are excluded. A local package must be independently verified and deliberately installed. No customer credentials or cloud approvals ship in it.
