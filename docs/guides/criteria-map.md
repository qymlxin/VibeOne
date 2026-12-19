# Link tasks to acceptance criteria

[简体中文](criteria-map.zh-CN.md) · [Workflow](workflow.md) · [Task returns](task-rework.md) · [Design and evidence](../design/delivery/criteria-map.md)

An export must include only the selected store's orders, reject former employees and finish within 30 seconds. The implementation task can support the first and third criteria. A permission check can also support the first. The plan then covers **two of three** criteria. The team can see that nobody has linked a task to the second standard.

| Question | Where to look |
| --- | --- |
| Has someone planned work for the criterion? | **任务覆盖** counts distinct criteria that have at least one explicit link. |
| Who owns the work and how far along is it? | Expand **关联 … 项任务** beneath the criterion to see the owners and task states. |
| Did the delivered change meet the criterion? | **逐条验收** shows the latest observed result for this submission. |

A completed task can still fail a test. Reviewers may test unlinked criteria. Every criterion needs a passing result before acceptance can be approved.

## Plan and review

1. Confirm the requirement to freeze its scope. During design, a product member, developer or administrator opens **任务**, creates or edits a task and expands **关联验收标准**. Check one or more standards using their displayed numbers. A repeated sentence can refer to two different positions. Save the task. Tasks added through a suggested plan start without links. Edit them to record the intended work.
2. Expand **任务覆盖** and choose **只看未关联** to inspect gaps. The link count has no effect on approvals. Unchecking the last task for a criterion or removing that task shows the affected numbers. Other tasks and links stay intact. To clear a task's links, uncheck every standard and save. If someone changed the requirement first, reload and check their changes before retrying.
3. The submission and review dialogs show coverage. In **方案与评审**, select a version to see the plan, assignment and task states at design submission. When a design is returned, edits apply to the current task list. The next submission freezes another version. Superseded plans do not jump to a changed or removed task.

## Implementation and acceptance

Open the current task list or overview. Expand a linked criterion and choose a task title to move keyboard focus to it. **等待前置** means a dependency must finish first. Reassignment and reopening keep the explicit links. At acceptance, record or retest the actual results separately. A failure does not automatically select tasks to reopen. Inspect the impact before [returning work](task-rework.md).

Under **方案与评审**, expand the original **验收明细**. For recorded links, the owner and state reflect the acceptance decision, before any returned tasks were reset. Expand each check to see the test evidence. **查看原证据 #…** requests the completion recorded for that linked task. The task proof and the test evidence answer different questions. A missing or mismatched reference yields no task proof. Older records can lack links, status history or an audit sequence. No assignment is reconstructed from current work.

## API and audit

Send `POST /api/projects/VO/commands` with a current requirement version, project credentials and a unique `Idempotency-Key`. This example updates T-1 to cover the first and third standards.

```json
{
  "type": "task.save",
  "id": "VO-128",
  "version": 8,
  "taskId": "T-1",
  "value": {
    "title": "Filter orders and measure elapsed time",
    "role": "backend",
    "owner": "developer",
    "dependencies": [],
    "criterionIndices": [0, 2]
  }
}
```

The API uses zero-based positions. Supply distinct integers in the confirmed list of up to 30 criteria. Omission preserves existing links when editing a task. An empty list clears them. The task audit records changes with the same one-based numbers shown in the interface. No raw link details are added to plugin envelopes or SDK requests.

The submitted plan retains `criterionIndices`. For each acceptance decision, `acceptance.linkedTasks` stores one state per linked task, with the original completion reference and digest when available. Use the decision's `designRevision` to find the frozen plan. For a recorded decision with `revision` 19, an authorized member can request `GET /api/projects/VO/requirements/VO-128/acceptance/19/T-1`. This uses the code submission version. It returns the one referenced completion or 404 when the association cannot be verified.

The delivery archive keeps the indices, task states, identities and evidence digests. See [how to check old evidence and fix input errors](task-rework.md#enter-and-check-evidence). Match `decisions[].linkedTasks` to `designs[].plan` by design revision and task ID, and `checks[]` to the decision by submission revision and criterion index. Previously frozen archives remain unchanged.
