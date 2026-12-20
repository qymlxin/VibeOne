# Review project delivery

[简体中文](project-flow.zh-CN.md) · [Delivery workflow](workflow.md) · [Integration](integration.md) · [Design and sources](../design/delivery/project-flow.md)

In **发布中心 → 交付度量**, a project administrator or product member can inspect a project without triggering a probe, agent, release or external request. Select 7, 30 or 90 UTC dates. The interval runs from midnight on the first date through the displayed capture instant. Today is partial. Records are grouped by their end time. An earlier start is valid.

## Read the four measures

- **需求交付周期** measures `requirement.create` through the final `release.close` in the same project and requirement. A non-production project can close work. An intermediary promotion, a successful deployment still under observation and work returned to development are all excluded until closure.

- **生产部署成功率** and **生产回滚成功率** classify attempts using each release’s recorded production flag. Each confirmed attempt belongs to the time of its receipt. Success share is successful receipts divided by successful plus failed receipts. Unconfirmed attempts are listed by dispatch request time and excluded from this denominator. They include ambiguous, missing or reversed receipt times. A duplicate receipt does not add an attempt.

- **事件恢复耗时** pairs `incident.report` or `incident.firing` with `incident.resolve` or `incident.resolved`. The workspace records the observed time. It cannot infer when an outage began before detection or which deployment caused it.

Select a measure to inspect its records. For example, one successful production deployment followed by a successful rollback contributes one success to each rate. The requirement returns to development. Closure still needs a later release and final observation. Without any confirmed receipt a rate displays `—`.

A known end with a missing, duplicated or reversed pair still contributes one completion or resolution. Its duration is excluded. A valid pair at the same instant measures zero. A recovery-only alert is a common missing duration. The median is the middle value or the mean of the two middle values. P90 is the ordered value at position `ceil(0.9 × valid samples)` starting at 1. The display rounds for readability and JSON keeps milliseconds. Avoid drawing conclusions from a small or incomplete sample.

## Find work that needs attention

**当前积压** includes every unfinished requirement now, even if unchanged for more than 90 days. The bars are relative to the largest stage. Select the number in a stage or in **全部阶段** to see records, oldest update first.

- **逾期** requires a due date earlier than today in UTC. A missing due date is excluded.

- **关联事件** counts distinct unfinished requirements directly linked to open or acknowledged incidents. Several linked incidents still count as one affected requirement. This signal can overlap overdue work. It covers neither the complete release gate nor every possible dependency. Open the row to see linked incidents on **发布与运维**.

- **未解决事件** counts individual open or acknowledged incidents, including unlinked ones and those linked to completed work. Selecting an incident searches by its full ID.

## Reconcile the JSON

Use **导出摘要与本页** after a successful read. Each file contains the project code, UTC dates, demo flag, report revision, aggregate counts, durations, selected scope, optional stage, total and at most 20 records starting at `page.offset`. The export omits business text, people, service locations, prompts and credentials. Treat IDs and delivery counts as internal information. The summary covers the selected interval and the full current backlog. The detail list covers the visible page only.

The matching member API is `GET /api/projects/{project}/flow`. The [OpenAPI export](integration.md#try-the-contracts-offline) documents the `ProjectFlow` response and the `projectFlow` operation. For example, review overdue work in the development stage and then read the next page if `page.total` exceeds 20. Replace the project and revision placeholders with your own values.

```http
GET /api/projects/SHOP/flow?days=30&scope=overdue&stage=development
GET /api/projects/SHOP/flow?days=30&scope=overdue&stage=development&offset=20&revision=REPORTED_REVISION
```

The defaults are `days=30`, `scope=delivery` and `offset=0`. Use `scope=delivery`, `deploy`, `rollback`, `recovery` or `active` for completed work, production attempts, resolutions and unresolved incidents. Use `backlog`, `overdue` or `blocked` for unfinished work, optionally filtered by `stage`. The stage must be one of the eight unfinished stages shown in `stages` on the report. Pages advance by 20 up to offset 1,000,000.

Requests use member authentication and the endpoint allows up to 30 reads per minute. Later pages require the same `revision`. Project activity, another period or UTC midnight can invalidate it. A 409 means the client must discard the earlier pages and refresh from offset 0 without a revision. The report is a live view. For the immutable closure record use the [delivery snapshot](integration.md#read-a-delivery-snapshot).
