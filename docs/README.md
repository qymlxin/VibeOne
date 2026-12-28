# VibeOne documentation

[简体中文](README.zh-CN.md) · [Architecture](adr/0004-chat-hosts.md) · [Build previews](guides/chat-build.md)

## Chat projects

- [Install the personal Mac app](guides/personal-desktop.md) · [Local agent setup](design/chat/personal-quickstart.md) · [Desktop grants](design/chat/desktop-grants.md)
- [Personal Rust Host](design/chat/local-host.md) · [Team Go Host](design/chat/server-host.md) · [HTTPS deployment](../deploy/chat/README.md) · [Host v1](design/chat/host-v1.md)
- [React workbench](design/chat/workbench.md) · [Desktop shell](../clients/desktop/README.md) · [Avatar settings](design/chat/avatar.md) · [Official SDK node](design/chat/execution-node.md)
- [Chat Apps](design/chat/apps.md) · [Local files](design/chat/references.md) · [Inbox handoff](design/chat/intake-bridge.md)
- [Legacy backups](design/chat/history-import.md) · [Read latency](design/chat/load.md)

## Delivery documentation

[简体中文](README.zh-CN.md) · [VibeOne](../README.md) · [Glossary](../GLOSSARY.md) · [Decision](adr/0002-delivery-platform.md)

Start with the scenario below. Each section pairs operating instructions with design decisions and test scope. For extension points, see the [plugin SDK](../packages/plugin-sdk/README.md).

[Engineering handoff and remaining work](guides/handoff-0.3.1.md) · [Follow one requirement from intake to incident recovery](guides/walkthrough.md)

## Distributed preview

- [Local demo](guides/cluster-demo.md) · [Compose and Kubernetes](guides/cluster-deploy.md) · [Capacity measurements](guides/cluster-capacity.md)
- [Architecture](adr/0003-distributed-delivery.md) · [Rust and React](design/delivery/cluster-client.md) · [Go workflow and permissions](design/delivery/cluster-commands.md)
- [App lifecycle](design/delivery/cluster-plugins.md) · [Catalog and permissions](design/delivery/cluster-catalog.md) · [Read-only review](design/delivery/cluster-review-assist.md) · [Intake and signed delivery](design/delivery/cluster-integrations.md)

The following 0.3.1 instructions use the pilot service and its own storage.

## Receive and install a release

- [VibeOne 0.3.1 · Release scope and open acceptance work](guides/release-0.3.md)
- [Distribution review of component declarations](guides/distribution-review.md)
- [0.3.1 verification results and digests](guides/release-0.3-verification.md) · [Offline verification supplement](../deploy/verification/README.md)
- [Prepare a private release](guides/pilot.md)
- [Verify the loaded service image](guides/image-verification.md)
- [Record a private installation review](guides/offline-acceptance.md)
- [Prepare a company deployment with Compose, Helm or a Linux service](guides/installer.md)
- [Run the private workspace on Linux](guides/host-install.md)
- [Publish a VibeOne host over HTTPS](guides/host-proxy.md)
- [Install a VibeOne workspace](guides/install.md)

**Design and verification**

- [Company installations · release criteria](design/delivery/company.md) · [Private distribution and offline administration](design/delivery/distribution.md) · [Repeatable private pilot handoff](design/delivery/pilot.md)
- [Offline acceptance of a private deployment](design/delivery/offline-acceptance.md) · [Prepare private deployment files before first sign-in](design/delivery/installer.md) · [Host the VibeOne workspace on a Linux machine](design/delivery/host-install.md)
- [Private host HTTPS entry point for VibeOne](design/delivery/host-proxy.md) · [A repeatable company pilot](design/delivery/setup.md) · [Project readiness and installation evidence](design/delivery/readiness.md)
- [Workspace loading and upgrades](design/delivery/loading.md)

## People, projects and audit

- [Configure project connections](guides/connections.md)
- [Triage personal notifications](guides/notifications.md)
- [Hand over project work when a member leaves](guides/ownership-handover.md)
- [Retain project audit events](guides/audit.md)

**Design and verification**

- [Enterprise login and subject mapping](design/delivery/identity.md) · [Company sign-in handover](design/delivery/identity-setup.md) · [Adding a project to a company instance](design/delivery/projects.md)
- [Project membership and invitations](design/delivery/directory.md) · [Project integration plans](design/delivery/connections.md) · [Personal notifications](design/delivery/notifications.md)
- [Find my notifications across company projects](design/delivery/project-switcher.md) · [Assigned work and handover](design/delivery/ownership.md) · [Hand over active responsibilities](design/delivery/ownership-handover.md)
- [Who can sign and close work](design/delivery/accountability.md) · [Export a project audit interval](design/delivery/audit-export.md)

## Messages and tickets

- [Connect a customer project](guides/integration.md)
- [Bring historical tickets into the inbox](guides/ticket-imports.md)
- [Review a draft from business messages](guides/intake-drafts.md)
- [Review business replies](guides/source-replies.md)
- [Ask one public Feishu question and review the reply](guides/feishu-questions.md)
- [Receive WeCom text in the inbox](guides/wecom-intake.md)
- [Verify GitLab comments for human review](guides/gitlab-replies.md)
- [Check Jira Cloud intake before upgrading](guides/jira-visibility.md)

**Design and verification**

- [Offline enterprise integration lab](design/delivery/integration-lab.md) · [Import historical tickets into the inbox](design/delivery/ticket-imports.md) · [Reviewing a draft from business messages](design/delivery/intake-drafts.md)
- [Choose what the draft service can read](design/delivery/draft-excerpts.md) · [Keep questions with the requirement](design/delivery/clarification.md) · [Business feedback on verified sources](design/delivery/feedback.md)
- [Bring a reply back to a requirement](design/delivery/source-replies.md) · [Ask one clarification through the original Feishu message](design/delivery/feishu-questions.md) · [WeCom text intake over the official bot connection](design/delivery/wecom-intake.md)
- [Signed GitLab tickets](design/delivery/gitlab.md) · [Verify a GitLab issue reply before intake](design/delivery/gitlab-replies.md) · [Jira Cloud intake and a channel filter](design/delivery/jira.md)
- [Jira Cloud visibility and upgrade checks](design/delivery/jira-visibility.md)

## Plan and deliver a requirement

- [Deliver a requirement](guides/workflow.md)
- [Plan an iteration and hand off unfinished requirements](guides/iterations.md)
- [Review team workload in an iteration](guides/iteration-workload.md)
- [Coordinate delivery across requirements](guides/requirement-dependencies.md)
- [Withdraw a requirement and resume it later](guides/requirement-withdrawal.md)
- [Review project delivery](guides/project-flow.md)

**Design and verification**

- [From business request to production evidence](design/delivery/product.md) · [Multi-role handoffs and evidence](design/delivery/collaboration.md) · [Plan delivery across requirements](design/delivery/iterations.md)
- [Team workload in one iteration](design/delivery/iteration-workload.md) · [Delivery prerequisites between requirements](design/delivery/requirement-dependencies.md) · [Withdraw or restore a requirement](design/delivery/requirement-withdrawal.md)
- [Project delivery measures](design/delivery/project-flow.md) · [Follow-up work from scope changes and incidents](design/delivery/follow-up.md)

## Design, review and acceptance

- [Link tasks to acceptance criteria](guides/criteria-map.md)
- [Compare a revised design with the last review](guides/design-comparison.md)
- [Know who can sign a design, code review or acceptance](guides/review-availability.md)
- [Track review findings](guides/review-threads.md)
- [Reopen tasks and check the previous evidence](guides/task-rework.md)
- [Send a reviewed change as a draft](guides/review.md)

**Design and verification**

- [Interactive prototypes in a design revision](design/delivery/wireframes.md) · [Trace a frozen acceptance criterion to planned work](design/delivery/criteria-map.md) · [Compare two revisions during design review](design/delivery/design-comparison.md)
- [Find a reviewer before and after submission](design/delivery/review-availability.md) · [Resolve findings before approval](design/delivery/review-threads.md) · [Explain the impact of reopening work](design/delivery/task-rework.md)
- [Reviewing changes on the customer runner](design/delivery/code-review.md) · [Hand a verified patch to the company review system](design/delivery/review-drafts.md) · [Evidence for every acceptance criterion](design/delivery/acceptance.md)
- [Delivery evidence at closure](design/delivery/evidence.md)

## AI workers and build evidence

- [Manage one coding worker with systemd](guides/worker-service.md)
- [Verify a coding engine on a test host](guides/sdk-acceptance.md)

**Design and verification**

- [Commission a project worker](design/delivery/worker-setup.md) · [Install a reviewed worker on an isolated Linux host](design/delivery/worker-service.md) · [Offline SDK worker readiness](design/delivery/worker-check.md)
- [Project limits for SDK work](design/delivery/runner-policy.md) · [Official SDK acceptance on an isolated host](design/delivery/sdk-acceptance.md) · [Project AI usage and limits](design/delivery/usage.md)
- [Trusted builds between tasks and releases](design/delivery/builds.md) · [Checking CI source against a runner checkout](design/delivery/build-source.md) · [Verify a merged change before code submission](design/delivery/merge.md)

## Release workloads and manage traffic

- [Deploy services and change traffic](guides/runtimes.md)
- [Reconcile an interrupted Docker or Podman deployment](guides/container-reconciliation.md)
- [Manage traffic across multiple paths](guides/gateway-routes.md)
- [Serve an upstream application under a public prefix](guides/gateway-prefix.md)
- [Verify a business response before production delivery](guides/business-checks.md)
- [Deliver a pinned application image](guides/kubernetes.md)
- [Verify a Deployment rollout and rollback on disposable K3s](guides/k3s-deployment-lab.md)

**Design and verification**

- [Deployment receiver wizard](design/delivery/receiver.md) · [Host deployments and gateway traffic](design/delivery/runtimes.md) · [Additional process and gateway managers](design/delivery/host-extensions.md)
- [Reconcile interrupted single-container deployments](design/delivery/container-reconciliation.md) · [Multi-path gateway releases](design/delivery/gateway-routes.md) · [Route a public prefix to an upstream root](design/delivery/gateway-prefix.md)
- [Keep multi-path gateway verification inside its time budget](design/delivery/gateway-probe-budget.md) · [Require a verified business response for production](design/delivery/business-checks.md) · [An approved image on a single Kubernetes Deployment](design/delivery/kubernetes.md)
- [Exercise the Deployment receiver on disposable K3s](design/delivery/k3s-deployment-lab.md) · [One release per deployment target](design/delivery/environments.md) · [Verify an artifact across environments](design/delivery/promotion.md)

## Observe, respond and recover

- [Deploy, observe and recover VibeOne](guides/operations.md)
- [Workspace opening and TLS gateway measurements](guides/capacity-0.3.md)
- [Monitor Linux memory and a writable volume](guides/node-capacity.md)
- [Monitor a gateway certificate and DNS records](guides/domain-health.md)
- [Monitor named Kubernetes resources](guides/kubernetes-objects.md)
- [Verify continuous Prometheus samples after deployment](guides/prometheus-window.md)
- [Respond to an incident and verify follow-up work](guides/incident-review.md)
- [Monitor incident response without creating alert loops](guides/response-metrics.md)
- [Back up and restore a Kubernetes instance](guides/claim-recovery.md)
- [Collect a private support report](guides/support.md)

**Design and verification**

- [Operations and recovery design](design/delivery/operations.md) · [Resource dependencies and release impact](design/delivery/topology.md) · [Continuous read-only resource checks](design/delivery/monitor.md)
- [Linux capacity checks for one mount](design/delivery/node-capacity.md) · [Certificate and DNS checks for gateway releases](design/delivery/domain-health.md) · [Inspect named Kubernetes objects](design/delivery/kubernetes-objects.md)
- [Read-only checks for data services and traces](design/delivery/data-services.md) · [Continuous Prometheus acceptance](design/delivery/prometheus-window.md) · [Incident response, review and prevention](design/delivery/incident-review.md)
- [Project metrics for incident response and corrective work](design/delivery/response-metrics.md) · [Operational evidence and service metrics](design/delivery/telemetry.md) · [Identity, continuity and isolation checks](design/delivery/continuity.md)
- [Backup verification and recovery rehearsal](design/delivery/backup-check.md) · [Back up and recover a Kubernetes installation](design/delivery/claim-recovery.md) · [Local support diagnostics](design/delivery/support.md)
- [Isolated mixed-load acceptance](design/delivery/load.md)

## Architecture and research

**Design and verification**

- [What informed the delivery workspace](design/delivery/research.md) · [UI contract · Requirement workspace](design/delivery/interface.md) · [Service contract and recovery](design/delivery/service.md)
- [Prototype release gate · passed](design/delivery/validation.md)
