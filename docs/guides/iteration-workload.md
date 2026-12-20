# Review team workload in an iteration

[简体中文](iteration-workload.zh-CN.md) · [Iteration planning](iterations.md) · [Ownership handover](ownership-handover.md) · [Design](../design/delivery/iteration-workload.md)

Open **迭代计划**, select a plan and choose **查看分工**. Every project member can inspect the team. The planning list filters by requirement owner. This view groups unfinished tasks by the person who will do the work. A requirement owner contributes to the count only through tasks assigned to them.

## Try the sample

1. Open [VO-128 in a fresh local demo](http://127.0.0.1:4317/#/VO/work/VO-128/overview) and select **订单体验 · 第 12 期** under **所在迭代**. Three tasks remain. One is ready, one is in progress and one is waiting. One other requirement still needs a breakdown.
2. Choose **查看分工 → 按成员**. Select 许言 to see the export progress task. Press Enter on that task to focus `VO-128 · T-3` on the current task page. Use browser Back to return to the iteration.
3. Reopen the dialog and select **看任务 → 等前置**. The QA task depends on `T-3`. Select **未拆需求** to review the requirement that still needs tasks. The search accepts a task or requirement number or title. Identical task numbers can appear under different requirements.

## Decide what needs attention

Only unfinished tasks in active scheduled requirements count. Each appears in one row below, evaluated in order. **我负责** uses the same rule for your own ready and in-progress tasks.

| Label | Meaning |
| --- | --- |
| 进行中 | Work has already started. |
| 待开发 | The requirement has yet to enter development. Review its design or approval. |
| 等前置 | At least one required task remains unfinished. The first one is shown. |
| 暂不可开始 | An active AI run on the requirement or missing assignment permission prevents starting. |
| 可开始 | The task can start in development. All earlier conditions have been checked. |

**需交接** flags unfinished tasks whose assignee has left or lost permission for the role. **AI 执行中** flags a queued, running or cancelling job. Both can overlap the rows above. Check [delivery prerequisites](requirement-dependencies.md) separately before submitting a release.

## Set a reference count

A product member (`product`) or administrator (`admin`) can select **设置上限** in an open plan. **全部成员** also includes people who can take a task and have no assignments yet. Select a person, enter an integer from 0 to 10,000 and record a short business reason. Do not put personal details into the project audit.

- A reference of 2 with 3 unfinished tasks shows **超出 1 项**. Zero means no planned work. Choose **调整上限 → 清除上限** to stop comparing. For someone no longer eligible for any task, an existing reference can only be cleared.
- The reference counts tasks. Effort, hours and [AI usage policies](workflow.md) are separate. The reminder leaves assignments, approvals and execution rights unchanged. Use **超出上限** or **需交接** to prioritize a conversation, then open the original task to adjust work.
- A change in assignment, a reopened task, withdrawal or a move updates live counts. References stay with the original member and iteration. Closing keeps the reviewed tasks, member names and comparisons as they were. Archived **全部成员** includes only people recorded at closure. Earlier closures without this data say so. Links open current work and explain when a task was removed.

## Connect a project tool

Use a project member credential. The paths below are relative to `/api/projects/SHOP`. Substitute the project code and iteration UUID.

| Request | Result |
| --- | --- |
| `GET /iterations/{id}` | Read `plan.version` and `workload.stamp`. The separate `snapshot` is used for closure. |
| `GET /iterations/{id}/workload?view=members&scope=over` | People exceeding their reference. Other scopes are `assigned` (default, unfinished work or a reference), `all` and `handover`. |
| `GET /iterations/{id}/workload?view=tasks&owner=developer&scope=ready` | Ready tasks for an owner. Omit `owner` for the team. Scopes are `all` (default, unfinished tasks), `ready`, `doing`, `waiting`, `planned`, `held`, `handover` and `unsplit`. Omit `owner` for `unsplit`. |

Both pages support `q` up to 180 characters and `offset` starting at zero. Each returns `items`, `total`, `offset` and `stamp`. Read up to 12 rows at a time. If the stamp changes, start again with the current report. Historical pages require a workload snapshot.

Send this example to `POST /commands` with a new UUID in `Idempotency-Key`. Replace `id`, `version`, `owner` and `stamp` with the reviewed values. Use `null` for `limit` to clear a reference. The reason must be a single line of 1–240 characters.

```json
{
  "type": "iteration.capacity",
  "id": "faab9f7a-5d8f-4d9f-98dc-72caacd93540",
  "version": 2,
  "owner": "developer",
  "limit": 1,
  "stamp": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  "reason": "Cover support this week"
}
```

After a lost response, retry the exact command with the same key. On HTTP 409, refresh and review before starting a new request. Only the iteration version changes. The internal audit records the operator, member ID, before and after values and reason. An optional [signed iteration subscription](../../packages/plugin-sdk/README.md#iteration-subscriptions) announces the change without the member's workload or the reason.
