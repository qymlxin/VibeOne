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

## Distinguish owners with the same display name

A project can contain two active members called 张伟. A native selector used to show two indistinguishable choices. [GitLab member details](https://docs.gitlab.com/user/project/members/) use both name and username. [HTML options](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/option) keep display text separate from the submitted value. Reuse the account format already used in review eligibility and the return preview.

- Compare the current project's display names after Unicode NFC normalization and collapsing whitespace. Include all project members in the comparison so that removing the previous owner from a reassignment list never makes the destination look like the same person. Keep every existing role and availability filter. Display `name（id）` for a collision, otherwise the original name. If a literal display name matches a generated label, give that person their own ID too. Repeat only for newly affected names. Missing historical members still show the saved ID. Do not change saved IDs, API values, read permissions, defaults or assignment order.
- Reuse the native selector for requirement creation and editing, new and edited tasks, plan adoption and single-task reassignment. For an ambiguous selection show a secondary line with the full, wrapping account ID so a clipped option can still be verified. Keep the required placeholder if the selected account becomes unavailable. Confirm the same account on the requirement, task and frozen plan. The visible candidate label never becomes the form value. In a shared row, align neighboring fields at the top so a wrapping account ID cannot stretch the role or priority selector.
- Before implementation, exercise the added dialog within `#assignment` with a unique name, duplicate names, a 64-character account, a change in eligibility, keyboard selection, focus recovery, contrasting themes and 320 px. Then verify the actual persisted owner for a requirement, a task and a reassignment, including the original reviewed plan, in a separate local instance.

After `npm run build`, run `node --experimental-strip-types e2e/check-owner-choices.ts` with local Chrome or Playwright Chromium. The check starts a separate loopback instance on `VIBEONE_TEST_PORT + 3` (47834 by default) using synthetic members. It compares the browser selections with the actual SQLite requirement owner, task owner, original reviewed plan and reassignment event. Its sign-in is independent of the shared browser fixtures.
