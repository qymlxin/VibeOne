# From business request to production evidence

[Research](research.md) · [Architecture decision](../../adr/0002-delivery-platform.md) · [Interface](interface.md)

A requirement is the unit of delivery. A support representative may see five messages about the same export problem. They select the relevant sources, request a draft, confirm scope and create one record. Design, commits, test evidence and an incident stay discoverable through its stable project key. A later incident can open a related item without erasing the original release.

## Shared vocabulary and rights

- An intake item is a preserved source, deduplicated by its upstream identity. Triage can merge messages, attach a source to an existing requirement or dismiss noise with a reason. Untrusted text is inert. External senders have no user rights.

- A requirement carries its owner, priority, scope, acceptance criteria and revision. A design is a versioned proposal covering impact, interface or prototype, validation and risks. A task is a bounded unit of work with role, owner, dependencies and completion evidence. A run is one attempt to assist a role. A completed run and completed task are recorded separately.

- Reviewers sign a specific version. A release targets one configured environment, artifact, rollback version and verification plan. Incidents link back to the requirement. An operator owns the feedback and recovery decision.

- Project access is assigned to individual identities. A viewer can inspect. Product staff triage and confirm requirements. Developers design and implement. Reviewers approve or return proposals and record verification. Operators dispatch and recover releases. Administrators manage the project. Production separation still applies to administrators.

## Decision table

| Stage | What unlocks the next stage | Return path |
| --- | --- | --- |
| Triage | A person confirms title, context and acceptance | Keep raw text, dismiss or link |
| Definition | Scope, measurable criteria and owner | Edit and clarify |
| Design | Saved proposal, validation evidence and a dependency-safe task plan | Revise and compare versions |
| Design review | Signed reason against the frozen design | Back to design |
| Implementation | All tasks completed with evidence and no active run | Reopen work before submission |
| Code review | Review of the actual changes with evidence | Back to implementation |
| Acceptance | Test result against the agreed criteria | Back to implementation |
| Release | Plan, separate approval, dispatch and correlated confirmation | Reject, reconcile failure or roll back |
| Observation | Health evidence after deployment and no open incident | Remediate or roll back |
| Delivered | History remains readable | Link incident to a new request |

## AI collaboration

Choose Codex or Claude Code per attempt. A product analyst turns evidence into questions and criteria. An architect and designer propose alternatives and validation. A planner proposes a structured task list. Developers work on one ready task in the requirement checkout. Code review, QA and operations roles inspect evidence and produce handoff notes. Expose context, engine, progress, cancellation, result and failures. Applying drafts requires a conscious action. Never fabricate a run or retry a write silently.

## Release acceptance tests

Verify end-to-end with a fresh database and again after restart. Include duplicate intake, two reviewers racing, a stale draft, an unauthorized project, a dependency cycle, failed and cancelled runs, failed dispatch, a late receipt, a failed probe, a new alert, rollback and successful closure. Verify no code provider fallback exists in the lockfile, browser bundle, server or worker. Keep real customer deployments outside automated tests.
