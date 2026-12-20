# Find a reviewer before and after submission

[简体中文](review-availability.zh-CN.md) · [Independent review](accountability.md) · [Findings](review-threads.md)

## Why show candidates

In an independent project the only administrator can submit a design or complete a development task. A new submission can then be absent from everyone's personal review queue. The contributor can still return it. The team needs to know who can sign before asking for a decision.

[GitLab approval rules](https://docs.gitlab.com/user/project/merge_requests/approvals/rules/#eligible-approvers) show eligible people. Its [approval settings](https://docs.gitlab.com/user/project/merge_requests/approvals/settings/) describe author and contributor exclusions. [Gitea's reviewer model](https://github.com/go-gitea/gitea/blob/main/models/issues/review.go) checks when a person's decision counts toward approval. This platform uses its own authenticated project roles and [existing conflict checks](../../../packages/contracts/model.ts).

## Decision and scope

- Before design or code submission, project the next stage using the current operator as submitter. Once submitted, use the actual recorded actors for design review, code review and acceptance. Consider only current project members with reviewer or administrator permission. Reuse `reviewConflict` when `separateReviews` is enabled. Keep admin subject to the same exclusions. Withdrawn, delivered and release work show no such panel.
- When a different submitter could enable independent approval, suggest an active member with submission permission and identify the resulting candidate. Recalculate with the alternate submitter so a contributor who is also the author or finisher never appears as a solution. After submission, only the current signers count. If nobody is eligible, help the user identify their project administrator. Give administrators a direct link to the existing membership page on the live requirement. Leave account changes, handover and invitations in their original flows.
- This is a read-only explanation of personal eligibility. It never assigns someone or changes submission, approval, return, notifications, plugin events or AI rules. Active runs, open findings, required checks and existing command authorization still apply. Use already loaded workspace members and the selected requirement. Suppress stale names on read failure or a changed review. Never request extra membership details or publish a roster externally.

## Screen and verification

Place a compact expandable row below the submission summary and above the tabs' content on the current requirement. Show the review stage, number of eligible people and at most three names. Use an amber warning, icon and plain-language next steps for an empty list. Display the active policy, identity and reason for each exclusion in a searchable roster with eight people per page. Include IDs to distinguish duplicate names. Buttons in the form must never send it. Keep long words wrapped, visible focus and natural keyboard navigation. Verify a standalone study first at desktop, tablet and 320 px in both themes, including error, empty, withdrawn, stale and changed cases. Then verify against project-isolated sessions, the review queue, actual submission, contributor rejection, an independent approval and acceptance.
