# Reopen tasks and check the previous evidence

[简体中文](task-rework.zh-CN.md) · [Delivery workflow](workflow.md) · [Eligible reviewers](review-availability.md) · [Design](../design/delivery/task-rework.md)

Suppose **T-1** selects orders by store. **T-2** checks export parameters and **T-3** checks store permissions. Both depend on T-1. **T-4** tests the result of both checks. **T-5** only changes the file name.

| Explicit selection | Affected downstream | Unchanged |
| --- | --- | --- |
| T-1 | T-2, T-3, T-4 | T-5 |
| T-1 and T-2 | T-3, T-4 | T-5 |
| T-3 | T-4 | T-1, T-2, T-5 |

T-4 counts once, even when reached twice. The relationships here are between tasks in one requirement. [Requirements waiting on another delivery](requirement-dependencies.md) have separate rules.

## Before deciding

1. In **评审代码** or **记录验收**, choose **退回修改**. In acceptance, expand **需复核的验收标准**. Each standard shows the latest failure, block or missing check from this submission. A successful retest removes a standard from this list. Use **查看验收标准** to inspect the tests. Decide which tasks need changes yourself.
2. Check the tasks you want to return. **直接选择** marks your choices and **下游** marks work that depends on them. A downstream checkbox can stay unchecked. The task will still reopen. Check it to record an explicit request to change that task as well. Review owners and the number of completions losing their evidence. Give a concrete reason and confirm. Cancel to leave the requirement unchanged.
3. During development, a person with the permission for an in-progress or completed task can choose **重开** on that task. Check the same impact preview before confirming. A pending dependant remains pending. The action preserves assignments and dependencies.

A review return requires reviewer or administrator permission. Existing independent approval rules still apply. A design return revises the plan. A pre-dispatch release rework and a successful rollback reopen all tasks under their existing rules. End active AI work before changing task state. If another person changes the requirement, reload and verify the impact again.

## After a return

Open **任务**. Check the reason and affected standards. Expand **重开任务** to see the current owner and progress next to the earlier assignment. A task marked **等待前置** must wait. Choose a task title to move keyboard focus to its controls. Complete the prerequisites and provide fresh evidence for each reopened task. Existing work outside the affected set keeps its completion evidence.

**查看评审记录** opens the latest review in **方案与评审**. Expand the original acceptance details there to check earlier tests. For a linked task, choose **查看原证据 #…** to load exactly one invalidated completion, its author, timestamp and SHA-256 digest. Close it when done. Following a failed read, retry or look up the original event in **审计日志**. A digest alone cannot recover the evidence. Pre-upgrade decisions can show only the affected IDs. A newer return involving a pre-upgrade completion can retain a digest without an exact event link.

The latest manual reopening remains on the task page until it is replaced or code is submitted. Older manual actions remain in the audit trail. Withdrawal hides active guidance. Review history remains available after withdrawal and resubmission. A new submission needs a fresh review and acceptance round. The previous test results are historical.

## API and data handling

Use the existing authenticated project commands with the current version and a unique `Idempotency-Key`. This example sends only the directly chosen IDs.

```json
{
  "type": "review.decide",
  "id": "VO-128",
  "version": 41,
  "outcome": "return",
  "reason": "Fix store filtering and rerun the permission checks.",
  "reopened": ["T-1"]
}
```

The saved decision's `reopened` contains the complete affected set. On new returns, `rework.selected` preserves the explicit selection and `rework.prior` holds task IDs, original status and owner, plus any finisher ID, evidence digest and audit sequence. For a manual `task.move` to `todo`, read `lastManualRework.rework`. Use `rework.revision`, the resulting requirement version, when obtaining a linked proof. In this example the new version is 42.

`GET /api/projects/VO/requirements/VO-128/rework/42/T-1`

The authenticated project member receives only `sequence`, `at`, `actor` and `evidence` for that recorded completion. Missing or mismatched links return 404. Keep old evidence out of the new return reason. Project members can already read the requirement and its audit history. The new references add no test or completion text to plugin messages, personal notifications or SDK instructions. The return reason itself can inform later SDK runs. Delivery snapshots keep identifiers, status and digests for new returns. Previously frozen snapshots are unchanged.

## Enter and check evidence

Give a readable report number, test observation or decision reason. `task.move.evidence`, `review.submit.evidence`, `review.check.evidence` and `review.decide.reason` support tabs and line breaks within the text. They are limited to 2,400 UTF-16 units after trimming. If you receive `400 invalid_input`, check the named field for embedded NUL, other unsupported control characters, broken Unicode or invisible-only content. Copy the relevant lines as plain text and retry. An invalid request changes no records.

Older audit entries can contain a NUL. The timeline and original-proof viewer preserve text on both sides, even when the separator itself is invisible. To verify an archived SHA-256 digest, decode the JSON response and hash the exact UTF-8 bytes of the `evidence` value, preserving line endings and any embedded `\u0000`. The display may hide invisible characters. The upgrade does not amend earlier observations or signatures. If an earlier observation is unreadable, retest before approval. For an unusable completion record, return or reopen the task and record fresh evidence.
