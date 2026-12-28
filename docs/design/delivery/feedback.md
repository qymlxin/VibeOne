# Business feedback on verified sources

[Chatwoot](https://github.com/chatwoot/chatwoot) separates replies from private notes. This design keeps public text separate from work discussions. Reference protocols are [GitHub issue comments](https://docs.github.com/en/rest/issues/comments), [GitLab issue notes](https://docs.gitlab.com/api/notes/), [Jira Cloud comments](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/) with [scoped service credentials](https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/), [Feishu replies](https://open.feishu.cn/document/server-docs/im-v1/message/reply) and [DingTalk group messages](https://open.dingtalk.com/document/development/the-robot-sends-a-group-message).

[Per-question Feishu clarification](feishu-questions.md) additionally binds the public wording to an open question and checks direct replies for manual review.

## Operator policy

Reply access starts off. The connection editor exposes it only on supported sources. Ticket services require dedicated operator-provided comment credentials independent of inbound signatures. Jira also requires its cloud ID. Chat replies require an explicit subset of the intake allowlist. DingTalk additionally requires the enterprise robot code and a verified group callback. Never retain a session webhook. Bind the return address to the project, configured authority and trusted incoming event at receipt. Old or unverified contacts need a new authorized message. Do not allow manual, imported or model-generated destinations. A new connection never silently takes over another authority's messages.

## Workspace

In the overview, place a business feedback action next to the source heading for product staff and administrators. Keep discussion unchanged. The focused modal shows exactly one linked source, its verified issue or group, and a fixed public message for the current stage or a structured request for missing context or acceptance criteria. No internal title, report, description, message text, people, artifact, log or credential is interpolated. Show the public tracking key and explain the scope. Acknowledge the destination and text before each send. Changing a selection, preview or attempt clears consent. Include empty, loading, unavailable, retry and recent receipt views with light, dark, narrow and keyboard checks.

## Dispatch and recovery

Recheck permissions, requirement revision, route, rendered content and previous attempt inside one transaction. Persist the attempt before calling an official API. One record per requirement, verified destination and public update prevents duplicate clicks and replays. No automatic sending, retry or fan-out. Use HTTPS without cross-host redirects. Check current ticket identity and visibility before writing. Only a typed provider receipt counts as accepted. Acceptance does not claim the user read it. Reconciliation distinguishes a confirmed post from confirmed absence, records operator and evidence, and never sends a message. Timeout, malformed success, interrupted operations and restored in-flight attempts need explicit reconciliation. Outdated progress messages cannot be retried. Limit attempt counts, redact failures and keep feedback out of webhooks and AI context.

Exercise the real signing and intake paths with isolated provider transports. Verify denial after role, source or version changes, exact request bodies and URLs, stale work, operator confirmation, restart recovery, browser replay and absent customer credentials. Do not send messages to external people during engineering validation.
