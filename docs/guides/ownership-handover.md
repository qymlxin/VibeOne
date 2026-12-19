# Hand over project work when a member leaves

[简体中文](ownership-handover.zh-CN.md) · [Delivery workflow](workflow.md) · [Design](../design/delivery/ownership-handover.md)

A developer coordinates a requirement and owns its unfinished export task. You need to move both to a colleague. **Work handover** changes the named person for each selected responsibility. A product member (`product`) or administrator (`admin`) can perform it within the project.

## Secure access and find the work

An administrator can disable a local account in **成员与权限** immediately. Follow your identity procedures for configured or enterprise accounts. Handing over work does not revoke or grant access. Members keep their own credentials, drafts, watched items, read receipts and approval history.

- For a planned departure, select the double arrow in the person's directory row, including a disabled row. Administrators can also do this before revoking access.
- In **需求池**, choose **工作交接** beside **新建**. The initial **需交接** list includes assignments to missing members and people without the required role. Use **查看范围** to check a specific active member's open responsibilities. A removed configuration identity may appear by ID alone.
- In a requirement overview, choose **协作成员 → 交接**. This opens that requirement's current responsibilities. A warning here or in [iteration risks](iterations.md) can point to a missing coordinator or an incompatible unfinished task assignment.

[Withdrawn requirements](requirement-withdrawal.md) are outside this list. Once restored, check **需交接** for people who left the team or lost the required permissions.

## Confirm a change

1. Check the project, requirement IDs and people. The count is in requirements, ten per page. A coordinator and each open task are separate checkboxes. Select up to 30 responsibilities on one page, using Space with the keyboard. Changing page or scope clears the selection. Choose a title to inspect the requirement before proceeding.
2. Select **核对交接**. Check the old IDs, then choose one replacement who is eligible for everything selected. Any active project member with a working role can coordinate. Developers and administrators can take every task. Reviewers can also take QA tasks. Operators can also take SRE tasks. A person with viewer access alone cannot take a responsibility. If there is no common replacement, go back and split the work.
3. Enter a short **交接原因** without sensitive details. Project members can read it in **动态**. Select **确认交接** and verify the count and recipient. **继续交接** reloads the list. Check **我负责** and [personal notifications](notifications.md) as the new member.
4. When a simpler change is enough, product members or developers can still use **改派** on one unfinished task during development.

When choosing a requirement or task owner, look for the member ID beside a shared name. After selecting a person, check their full ID under **成员编号** before saving. Long IDs wrap on phones. If the person loses eligibility, select an eligible replacement.

## Resolve blocks and conflicts

- End or cancel active AI work first. Wait for confirmed deployment and rollback receipts, including attempts with an uncertain result.
- During design review the staffing proposal is frozen. Wait for the review, or have the reviewer return the design for correction. Tasks can move during design or development. Completed tasks and delivered requirements retain their history.
- In development with CI checks, submit a new build for the updated revision once all tasks are complete. Existing decisions, submitted plans, progress, dependencies, evidence and signers are retained. A handover does not complete a requirement or contact the requester.
- A stale revision, changed assignee or lost permission rejects the entire selection. Choose **刷新清单**, check again and resubmit. After a network interruption retry the unchanged submission in the same dialog to reuse its request key. If the dialog closed, check **动态** and the remaining list first.

## Connect an internal tool

Read `GET /api/projects/{project}/ownership` with a project member credential. Omit filters to find invalid assignments. Pass either `member` or `requirement` for an explicit scope. Use `offset` in requirements. Each returned position identifies `from`, plus `task.id` for an open task. Check `lock` and `recheck`.

Send `POST /api/projects/{project}/commands` with an `Idempotency-Key` unique to the reviewed operation. Replace the example values with IDs and versions from the preview.

```json
{
  "type": "requirement.handover",
  "owner": "successor",
  "reason": "Team rotation",
  "assignments": [
    { "id": "SHOP-31", "version": 7, "from": "former" },
    { "id": "SHOP-31", "version": 7, "from": "former", "taskId": "T-2" }
  ]
}
```

One transaction updates each affected requirement once. The command returns the first updated requirement reference. Read the list again to check the rest. Each requirement has a local audit entry. Configured `requirement` subscriptions receive a minimal event that omits the note and person names.
