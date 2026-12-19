# Triage personal notifications

[简体中文](notifications.zh-CN.md) · [Delivery workflow](workflow.md) · [Notification rules](../design/delivery/notifications.md)

Open **我的通知** next to the requirement pool. The bell counts unread notifications for your account in the selected project. Another member can read the same review request independently. Switch projects to see the other project's notifications. The center sends no email, chat messages or desktop alerts.

## Start with the unread list

1. Choose **未读** and select a source, such as **待评审**. The counts on **全部** and **未读** cover every source in the project. The list shows up to 20 matching results at a time, newest first. Dates and times use UTC.
2. Press Enter on an item to open its incident or requirement and mark the item read. Choose **标为已读** to stay on the list. Reading a review leaves it in **待我评审** until an eligible person makes the decision.
3. Choose **全部已读** to review the total across every source and page in this project. **确认已读** acknowledges the captured set. A new assignment or a new change to a followed requirement that arrives during confirmation remains unread.
4. To revisit an item, choose **全部**. Closed questions, completed reviews and work you no longer own leave the list. The originating requirement keeps the history.

In a [fresh demo](http://127.0.0.1:4317/#/VO/notifications), try **待澄清** for `VO-123` and **关注动态** for `VO-121`. Only synthetic data belongs in a shared demo. Members using the same demo identity share read state.

## Why an item appears

| Source | What needs attention |
| --- | --- |
| 工作分派 | You own an open requirement or one or more unfinished tasks. The row combines your assignments for that requirement. New or reopened work makes it unread again. Completing part of the work preserves the existing read state. |
| 待澄清 | Product members and administrators see unanswered questions. Opening a new question or reopening a previous one renews the reminder. Use the overview to record a decision. |
| 待评审 | Eligible reviewers and administrators see design, code, acceptance, release and rollback decisions. The same independence rules as **待我评审** apply. |
| 评审问题 | Owners and submitters with an active working role see the count of [open findings](review-threads.md) during review and rework. The same person receives one row. Opening or reopening a finding marks it unread. Partial resolution keeps your receipt. Your reply refreshes the request for eligible reviewers. |
| 事件响应 | Operators receive open incidents, requests for review after recovery and new evidence to verify. The receiving operator sees the handoff. Each assignee sees their open corrective actions for an incident together, including the earliest due date. [Review the response and evidence](incident-review.md). |
| 截止提醒 | Your requirement or a requirement with unfinished tasks assigned to you reaches its own deadline. It reappears once when overdue. An overdue reminder remains read on subsequent days until the due date or responsibility changes. |
| 关注动态 | The latest action by someone else on a requirement you follow. Choose **关注** on the requirement to start receiving future changes. **取消关注** removes this reminder. The original activity includes the details. |

A requirement can have different reasons to notify you. For example, a task assignment and its deadline have separate read states. Use **我负责** for a prioritized list of your current work. If a refresh fails, marking pauses. Choose **重新加载** before retrying. If a notification has changed or disappeared, review the latest list first.

[Withdrawing a requirement](requirement-withdrawal.md) clears its active reminders. Followers can still see that someone withdrew it. Restoration renews reminders for current responsibilities.

## Connect an internal client

Use a project member credential. Replace `SHOP` in `GET /api/projects/SHOP/notifications?state=unread&kind=review&offset=0` with the current project. The server infers the person from the authenticated request. Use `state=all` for both states. Valid kinds are `all`, `assignment`, `review`, `finding`, `incident`, `clarification`, `deadline` and `following`. For incidents use `source.incident` to navigate. An unlinked incident omits `requirement`. The notification includes the incident title and excludes the notes.

`total` is the filtered count. `all` and `unread` cover all sources. `revision` corresponds to `notificationRevision` in the workspace. Reuse its polling cycle and project event cursor to refresh a visible page. Read receipts are private and do not generate project events. Keep page caches separate by project and session.

After the member chooses an action, send one of the following JSON bodies to `POST /api/projects/SHOP/commands`. Use a fresh UUID for `Idempotency-Key` and reuse it only for an exact retry. Here `page` is the response the member reviewed and `row` is the selected item.

```js
const { through, today, stamp } = page
const single = { type: 'notification.read', id: row.id, through, today, stamp }
const bulk = { type: 'notification.readAll', through, today, stamp }
```

Keep all three boundary fields together and unchanged. A later UTC deadline phase stays unread even if the notification ID is unchanged. A missing row or changed visibility can return HTTP 404 or 409. Read a fresh page and ask the member to review it. A page stamp grants no access. See the [notification types](../../packages/contracts/notifications.ts).

## When you work in several projects

Choose the project name in the sidebar to see up to six projects at a time, with the current one first. Search names or codes locally. A project's name opens its requirement pool. The bell opens **我的通知** for that project. Neither action changes read receipts. Counts refer to unread notifications. **评审** includes unresolved review findings. **事件** includes response and corrective duties. **截止** covers requirement deadlines. **其他** includes assignments, clarification and followed activity.

Each preview reflects your current rights in the selected projects and uses the same UTC day as the bell. It is a snapshot. Choose **刷新未读数** to check again. If the whole page is unavailable, open the project directly or refresh your session after membership changes. The [switcher](../design/delivery/project-switcher.md) requests counts on demand and never retrieves another project's notification text.
