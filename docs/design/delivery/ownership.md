# Assigned work and handover

[GitHub Issues](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests) supports matching an assignee and text. [GitLab](https://docs.gitlab.com/user/project/issues/managing_issues/) combines work filters and editable assignees. Here the requirement owner coordinates delivery and a task owner carries out a smaller obligation. People need to find both through the same requirement queue.

## My assignments

Add one filter in the existing list. The service derives the caller from the current project, then filters before counting and paging. Include each unfinished requirement once when owned by the caller or when at least one unfinished task belongs to the caller. Search still matches title or ID. Personal results sort by high priority, then earliest due date (missing dates last), then recent activity. Only this view adds a muted line with ownership and counts of unfinished, ready and in-progress tasks. Use the [iteration workload](iteration-workload.md) rule. A ready task must be pending in development with finished dependencies, an eligible owner and no active run on its requirement. Click through to tasks if assigned any, otherwise open the overview. State the absence of active assignments. Keep pending, retry, keyboard and narrow states.

## Planning and handover

A planner can propose titles, roles and dependencies. A human assigns members using one selector per row while adopting a sequence or importing a plan. The old single `owner` field is accepted for common ownership. A new `owners` list aligns with task order. Require exactly one form and recheck every assignee and dependency before committing. Developer or admin can handle all task roles. QA also accepts reviewers. SRE also accepts operators. The product owner of a requirement may be different. Validate again at design submission.

While development is open, a developer or product member can use `task.reassign` on an unfinished task. Require a different eligible person and a handover reason. Preserve status, dependencies, the reviewed snapshot and the original evidence for unrelated work. Audit the caller, old and new IDs, task and reason. Enforce active-run and revision checks. Completion authority remains role-based. The actual finisher continues to determine independent review.

## Prototype

The main study includes the personal filter, with `#assignment` for the full adoption and handover controls. Group title, role and dependencies at left with the native owner control on the right. Stack them on narrow screens. An empty candidate set explains which access is needed. Handover uses a reason dialog and focus returns to the initiating control on Escape. Test both colors, 320px, member changes, missing candidates, partial input and immutable prior plans.

Chrome verified the fourth filter and task navigation across six widths (320 to 1440 pixels). The assignment study passed keyboard focus recovery, required reason, missing candidates and dark-mode checks. Inspected the wide plan and both phone states before implementation.
