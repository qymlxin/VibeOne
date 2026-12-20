# Change members and clear queued work

[简体中文](roster.zh-CN.md) · [Prototype](roster.html) · [Contract](host-v1.md)

These operations change shared execution state. Both Hosts authorize and commit them. Use existing command receipts and project locks. An App cannot approve or replace them. Require a project member or administrator, prohibit archived sessions, reject malformed requests with 400, viewers with 403, missing sessions with 404 and conflicts with 409. Return the session ID.

- `session.members {id,previous:string[],agentIds:string[]}` requires two ordered lists of 1–8 unique valid agent IDs. Compare the entire previous list under lock. Require all selected agents in the project. Permit only idle conversations without queued work. Retain any agent referenced by a turn, including cancelled work. Preserve existing contexts. The first ID becomes the default recipient. Paused idle sessions and identical valid lists are allowed.
- `session.clear {id,turnCount:number}` requires the current total number of turns as a nonnegative 32-bit signed integer. Cancel only queued turns, preserving history, current execution, pause state and contexts. An empty queue is a successful no-op. A new turn after review invalidates the request.

Use the existing management sheet, theme, error area and focus rings. Selecting members opens checkboxes, a default-recipient selector and an explicit Save button. Disable empty, unchanged, busy or excessive selections. Offer a separate queue action with title, count, consequences and cancel or confirm controls. Never show writes to viewers. Retain choices on conflict. Inspect at 570px light and 320px dark. Check cancellation, actor restrictions, idempotent retries, stale submissions, context preservation and concurrent queue changes on both Hosts.
