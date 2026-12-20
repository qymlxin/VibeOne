# Plan an iteration and hand off unfinished requirements

[简体中文](iterations.zh-CN.md) · [Delivery workflow](workflow.md) · [Team workload](iteration-workload.md) · [Planning rules](../design/delivery/iterations.md)

A product lead needs to ship filtered order exports and a refund report together. Create one **iteration** to give both requirements a goal and dates. Development, acceptance, release and observation still happen on each requirement. Scheduling and closing an iteration leave the stages, owners, deadlines, reviews and delivery evidence intact.

Open **迭代计划** in the project. Every member can read the plans. A product member (`product`) or administrator (`admin`) can change them. A [fresh demo](http://127.0.0.1:4317/#/VO/iterations) has two open iterations and three requirements ready to schedule. Existing instances keep their data.

## Schedule the work

1. In **未结项**, select **新建迭代**. Give the plan a distinct name, a measurable goal and dates. A one-day plan is a milestone. Up to 32 open plans may overlap in one project. Each has room for 100 requirements, including those delivered.
2. Select **排入需求**. Search by key or title. Press Space to select a row. Selections survive searches and page changes. Use **查看已选** to check the combined list before confirming. Only active requirements outside all open plans appear. If someone assigns an item to another plan first, the entire submission fails. Reopen the picker to review the current list.
3. To check a blocker, select the requirement. The link opens its latest details. Use **所在迭代** on the requirement overview to return to its current plan. A requirement can belong to only one open iteration.
4. For a change in schedule, use **调整迭代**. To move a single unfinished item, choose **调整排期** beside it, select another unexpired plan with room or **退回待排期**, then record a reason. A delivered item stays in its plan. Returning an item keeps the original requirement.

[Withdrawing a requirement](requirement-withdrawal.md) removes it from the open plan and the pool of scheduling candidates. Restoring it returns it to the backlog. Closed snapshots remain unchanged.

Use [**查看分工**](iteration-workload.md) to check unfinished tasks by assignee across the iteration, including work waiting on another task or needing handover. A personal reference count only raises a reminder. Each iteration has its own references.

## Read the progress indicators

| Indicator | Meaning |
| --- | --- |
| 已交付 | Delivered requirements at stage `done` divided by total scope. Completed tasks alone contribute nothing. |
| 已过整天 | Full calendar days elapsed since the start, capped at the length of the plan. Both endpoints count. Use UTC for all dates. |
| 已逾期 | An unfinished requirement passed the earlier of its own due date and the iteration end. The row shows the original due date when set. |
| 有阻塞 | One or more current signals, such as an [outstanding delivery prerequisite](requirement-dependencies.md), unavailable owner, unanswered question, returned design, failed build or acceptance check, uncertain release receipt or unmet observation condition. |

A requirement can be both blocked and overdue. Filter by owner, title or key to investigate. A plan ending May 6 accepts new work through May 6 UTC. On May 7 it remains open for transfers, date corrections and closure. An expired plan with unfinished work shows **超期**. With no work left it shows **待结项**.

## Close and review

Choose **结项** and review the full scope, including rows hidden by filters. If five of eight have shipped, the closed report will show **5 / 8**. Expand **核对未完成需求** to review the other three. Choose one destination for them, either **退回待排期** or an unexpired plan with a later end date and room for all three. For multiple destinations, move individual items before closing. If nothing remains, skip the destination.

Enter a closing note and choose **确认结项**. This action is permanent. The source, destination and audit events commit together. Changes to the plan, workload, prerequisites or delivery progress may invalidate the review. So can the start of a new UTC day. Reload, inspect the new totals and make a fresh decision.

Open **结项记录** to see who closed the plan, when, why, where unfinished work went and what the team had delivered. Later progress in the destination leaves the original **5 / 8** unchanged. A requirement link always opens the current version. Treat the internal report and audit text as project data.

## Integrate with project tools

With a project member credential, use the following routes relative to `/api/projects/SHOP`. Replace `SHOP` with your project code.

| Request | Result |
| --- | --- |
| `GET /iterations?status=open&offset=0` | Up to 20 plans. Use `closed` for history. |
| `GET /iterations/backlog?q=SHOP-12&offset=0` | Up to 20 unscheduled items and current revisions. |
| `GET /iterations/{id}` | Plan, requirement rows and, on open plans, destinations and the review token `snapshot`. |
| `GET /iterations/{id}/workload?view=members` | [Assignees and task counts](iteration-workload.md) from current work or archived records. |
| `POST /commands` | Send a [typed command](../../packages/contracts/commands.ts) as JSON with a fresh UUID in `Idempotency-Key`. Reuse a key only for an exact retry. |

For example, a product member can send this command after choosing suitable dates.

```json
{
  "type": "iteration.create",
  "value": {
    "name": "May reports",
    "goal": "Deliver filtered exports and the refund report",
    "start": "2028-05-01",
    "end": "2028-05-06"
  }
}
```

Use the returned `id` and `version` on subsequent commands. Supply all four fields in `value` for `iteration.update`. Send an array of `{id, version}` pairs in `items` for `iteration.add`. For `iteration.move`, send one pair in `item`, a `reason` and a `destination` of `"backlog"` or a target plan pair. For `iteration.close`, use the latest reviewed `snapshot`, a `reason` and a destination only when work remains. Read the current details again on HTTP 409.

For optional notifications an administrator can use **集成与插件 → 配置接入 → 事件订阅**. Select **迭代计划** explicitly. Clear the two defaults if only planning events are needed. Confirm `iteration` in the downloaded plan and host policy, then [activate the connection](connections.md). Verify the [signed CloudEvents](../../packages/plugin-sdk/README.md#iteration-subscriptions) on the receiver. These identify changes without names, goals, scheduled dates or reasons. Reading the schedule requires separate member access.
