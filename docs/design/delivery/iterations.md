# Plan delivery across requirements

A project needs a dated objective, a list of commitments, signals about exceptions and an accurate record of what happened. An iteration groups requirements over a calendar interval. A one-day interval can be a milestone. The requirement remains the only unit of delivery.

## Evidence and decisions

[Plane cycles](https://docs.plane.so/core-concepts/cycles) and its [cycle API](https://github.com/makeplane/plane/blob/preview/apps/api/plane/app/views/cycle/base.py) inform the explicit decision about unfinished work on close. [OpenProject versions](https://www.openproject.org/docs/user-guide/projects/project-settings/versions/), [roadmap](https://www.openproject.org/docs/user-guide/roadmap/) and [version model](https://github.com/opf/openproject/blob/dev/app/models/version.rb) inform date ordering, direct access to work and the distinction between elapsed time and completed scope. Follow [the existing interface](interface.md). Never change a task, review, release or required approval by moving a requirement on the schedule.

## Workflow

- All members read project plans. Product and admin identities create, revise, select scope, move work and close. No automatic closures. Preserve both a goal and a reason to close. Use UTC dates, inclusive of the start and end. Label the clock in the interface. A date becomes overdue the day after its end. A past window still needs an explicit close. The earlier of a personal due date and the window end identifies late unfinished work. Report the original due date as given.
- Up to 32 open iterations per project, possibly parallel. Each holds up to 100 requirements. Give active plans distinct names. Search the paged unscheduled backlog by key or title and add a multi-selection. An unfinished requirement may appear in only one open plan. Keep delivered requirements in their plan. A reasoned move can return unfinished work to the backlog or to another open plan with available space.
- Measure progress in delivered requirements out of total scope. Only the delivered stage contributes. No estimates from task counts. Show the separate elapsed calendar days. Highlight outstanding questions, unavailable owners, explicit design, build, acceptance or release failures, uncertain dispatch and failed observation prerequisites using the same data as delivery. Blocked and overdue counts may overlap. These signals are for planning, not an additional workflow gate.
- Closing freezes the member, time, reason, dates, scope, requirement titles, owners, stages, blockers, due dates and completion totals. The closer explicitly chooses a later non-expired open plan for all remaining work or releases it to the backlog. The destination has its own revision and scope check. Freeze the [team workload](iteration-workload.md) on closure. Each iteration keeps its own advisory task limits. Changes to the current plan, destination or visible evidence require a new review. Later deliveries do not change the closed report. Links always open the current requirement.

## Interface before implementation

Place 迭代计划 beside the requirement pool. Use a quiet list of schedules, aligned dates, modest status labels, a compact completion bar and two selectable lists for live and historical plans. The schedule detail has a return action, title, goal, date range and adjacent scope and time indicators. Group editable actions away from read-only filters. Show the full work key and title, accountable owner, deadline, stage and exception reasons. Preserve the route on reload. Provide a link from the requirement overview to its active plan. Stack fields and actions in the same reading order on small screens. Reuse the existing color tokens and four-bar identity.

Use existing accessible dialogs for editing, multi-select, moving and closing. Show the exact count, names, remaining capacity and consequence of a move. Keep input on failure, guard double submits, block changes on stale reads and return keyboard focus. Distinguish loading, empty, no search result, failed reload and read-only states. Inspect both themes, keyboard interactions, long labels, conflict handling and 320 px through desktop in the independent prototype before product changes. Repeat browser checks on the actual service.

## Persistence and verification

Use a project-bound iteration record in the current store. Read only scoped data and expose bounded query pages. Validate commands on the server and use the same transaction, request identity, revision checks and audit events as other delivery mutations. A close checks the reviewed scope again before committing both plans. A requirement keeps its own revision and evidence. Test simultaneous planning, permission and project boundaries, UTC edge dates, independent schedules, stale plan and requirement references, replay, capacity, rollback, reopen after restart, archived snapshots, trace links and read-only access. Record any limitations in the guide.

## Review after the first study

An overdue plan must remain clearable. Prevent further additions after its UTC end, keep adjustment and transfer available, and explain that changing the window requires a separate revision. On the requirement overview, place a compact dated link after the team list when the requirement has an open plan. Long names wrap. The link goes to the existing iteration route. A member without write privileges can still follow it. Use the same presentation on fresh demo data, created only with the existing sample workflow. Validate overdue and backlink states before connecting production data.

Keep derived summary work proportional to assigned keys when many completed requirements exist in the project. A closed report uses its own stored stage labels, even after subsequent delivery.

## Optional signed iteration events

An enterprise may need a separate calendar or portfolio reader. Follow [CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md), [structured HTTP delivery](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/bindings/http-protocol-binding.md) and the [webhook guidance](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks) on event selection and deduplication. Use the existing signed delivery queue and its project-specific key. An event cannot approve work, write a calendar or access the API by itself.

Append 迭代计划 as an unchecked category in the existing event subscription dialog. Keep the defaults for release and incident. Explain the minimum metadata in the group help text. Test the existing connection prototype first with keyboard selection, no selection, review and narrow layouts in both themes. Include the exact event groups in the normal host review.

Match only the `iteration.` event prefix. Use the iteration UUID as subject. Only add and move events also identify the affected requirement. Keep names, goals, dates of planned work, comments, closure reasons, titles and report content out of both the queued event and the outgoing request. Preserve the action type, audit sequence, project, time, actor ID and standard event identity. Verify the signed bytes at a real loopback receiver, project and category isolation, stable redelivery after a temporary rejection, no enqueue after rollback and unchanged previous defaults. No real external notification.

## Large project integration

Use the same [transactional requirement index](load.md) as the queue to select backlog IDs. Keep the project filter, exact search semantics, exclusion of open memberships and ordering by priority, due day, last update and stable ordinal. Only read complete records on the visible page. Include a backlog read in each load cycle, cross-check the totals against seeded active work and the page order against raw records. No response or screen changes.
