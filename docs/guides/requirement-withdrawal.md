# Withdraw a requirement and resume it later

[简体中文](requirement-withdrawal.zh-CN.md) · [Delivery workflow](workflow.md) · [Planning](iterations.md) · [Design](../design/delivery/requirement-withdrawal.md)

A finance team needs to reconsider the columns in an export. **Withdrawal** removes the requirement from active work while preserving its ID, delivery stage and evidence. **Restoration** resumes it at that stage, ready to schedule again. For a change in timing alone, use [调整排期](iterations.md) to move it to another iteration or to the backlog.

## Record the decision

1. A product member (`product`) or administrator (`admin`) opens **需求池 → 概览** in the project. Select **撤回需求** below **最新动态**.
2. Check the project, requirement, version, stage, unfinished task count and the iteration affected. Write a single-line reason of up to 480 characters. Project members can read the reason in **动态**. Leave out credentials and customer details.
3. Choose **确认撤回**. If the requirement is scheduled, the open iteration loses that item in the same transaction. Check the **原迭代** link on the withdrawal record to verify its scope. Earlier closure reports stay unchanged.
4. Any member can use **已撤回** or **全部** to search by ID or title. Bookmarks, the original ticket, related links and direct URLs still lead to the record. Check the reason, person and time above the tabs. You can still follow or unfollow it.

The example export remains in its original stage with tasks and reviews visible. Delivery edits, comments, new links, follow-ups, AI execution, build submission and business replies are unavailable. Product members and administrators can inspect earlier **回告记录** for supported sources. These actions send no completion message to the requester. A repeated source delivery or matching historical import preserves the original link. Existing operational incidents remain actionable.

Check [delivery dependencies](requirement-dependencies.md) before confirming. A withdrawn prerequisite keeps downstream release plans on hold. The downstream team can wait for restoration and delivery or remove the link with a recorded reason. Withdrawing a downstream requirement preserves its prerequisites for restoration.

## Resolve a blocked withdrawal

| What you see | Next step |
| --- | --- |
| Active AI execution | Use **查看执行**. Wait for completion, or have an authorized member cancel it. Wait for cancellation to finish. |
| Feedback sending or unconfirmed | Use **核对回告**. Check the original channel and reconcile any uncertain result. |
| Waiting for release | Use **查看发布**. A reviewer must **退回开发** first. An unsent, rejected plan remains in the history. A single webhook cancelled before the send counts as unsent only with matching pipeline audit and no receipt, dispatch or other execution evidence. |
| A prior dispatch | Check receipts and follow the release and rollback procedures. A failed or rolled-back deployment still has a dispatch history. |
| Delivered | The delivery record is final. Use **新建跟进** for later changes. |
| A version or schedule changed | Choose **重新核对**. Reopen the dialog and review the latest scope. A conflict leaves both records unchanged. |

If a response is lost, use **原样重试** without changing the request. If the dialog has closed, inspect **动态** first. A colleague may already have restored the requirement. When you see **操作已记录，需求已有后续变更**, rely on the latest details and the recorded sequence of actions.

## Restore and verify

From **已撤回**, open the item, choose **恢复需求**, provide a fresh reason and select **确认恢复**. The requirement returns to its original stage outside all open plans. Recheck its due date, use [工作交接](ownership-handover.md) for unavailable owners and agree on the next iteration. Owners, task progress, dependencies, review decisions, reviewer exclusions and acceptance evidence remain in place. A submitted build stays with its submission. In development, report a new build for the current revision when required. Review a fresh preview before sending any feedback.

Withdrawal removes outstanding assignment, deadline, clarification and review reminders. Restoration creates fresh [personal notifications](notifications.md) for current responsibilities. Followers see the latest change by another member. The open backlog, overdue work, blocked work and completed delivery counts exclude withdrawn requirements. The project metric `vibeone_withdrawn_requirements` reports the current count separately.

## Integrate a project client

Read `GET /api/projects/SHOP/queue?kind=requirement&scope=withdrawn&q=SHOP-12`. Use `scope=linkable` for a picker that excludes withdrawn items. For work actions read `GET /api/projects/SHOP/requirements/SHOP-12`. Check `item.status`, `item.stage`, `item.version`, `item.withdrawal`, `withdrawalLock` and `iteration`. The lock is a hint for authorized users. The server rechecks each operation.

Send one JSON body per `POST /api/projects/SHOP/commands` using project credentials and a fresh UUID in `Idempotency-Key`. For withdrawal, send exactly the open iteration's ID and version, or `"iteration": null` if unscheduled.

```json
{
  "type": "requirement.withdraw",
  "id": "SHOP-12",
  "version": 7,
  "iteration": {
    "id": "87f0c26c-a89f-4212-ae28-b1d5b2ec9a5a",
    "version": 3
  },
  "reason": "Finance is reviewing the export columns"
}
```

Read the requirement again before restoring. In this example the withdrawal advanced the requirement to version 8.

```json
{
  "type": "requirement.restore",
  "id": "SHOP-12",
  "version": 8,
  "reason": "Finance confirmed the export columns"
}
```

Reuse an idempotency key only for an identical retry. Check the latest detail on HTTP 409 and after a replay. Each change records a local audit event. Optional signed `requirement` and `iteration` subscriptions include `requirement.withdraw`, `requirement.restore` or `iteration.withdraw` as appropriate. They omit reasons, names and business text.
