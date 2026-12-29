# Personal notifications

A project member needs to find new responsibilities, urgent decisions and changes they chose to follow. An unread signal belongs to one person in one project. Reading it never changes a requirement, answers a question or approves a review.

## Research and scope

[GitHub notifications](https://docs.github.com/en/rest/activity/notifications) expose the reason for each thread and bound bulk reads. [Linear Inbox](https://linear.app/docs/inbox) keeps unread controls and keyboard navigation close to the item. [GitLab's To-Do List](https://docs.gitlab.com/user/todos/) supports grouping. [Gitea's model](https://github.com/go-gitea/gitea/blob/main/models/activities/notification.go) and [user endpoints](https://github.com/go-gitea/gitea/blob/main/routers/api/v1/notify/user.go) illustrate issue-scoped updates and person-specific read filters. Reuse existing project access, audit events, favorites, requirement IDs and delivery controls. Stay inside the workspace. Send no chat, email, plugin or desktop message.

**我负责** lists work by current priority. **待我评审** lists decisions still needed, even after reading a notification. **已关注** is a person's subscription list. **我的通知** highlights what needs attention, retaining one row per requirement and reason for that recipient. Keep read rows while relevant. Resolve or replace them when the underlying responsibility changes.

| Reason | Eligibility and renewal | Destination |
| --- | --- | --- |
| Assignment | Active requirement owner or assignee of an unfinished task. Combine assignments. Adding or reopening work renews the signal. Finishing a subset keeps the read state. | Tasks when assigned, otherwise overview |
| Clarification | Product members and administrators while questions remain. New or reopened questions renew the signal. | Overview |
| Review | Eligible reviewers and administrators for design, code, acceptance, release or rollback. Mirror separation of duties including production policy. A new review stage or submission is a fresh decision. | Existing review controls |
| Review finding | [Open design or code findings](review-threads.md) go to the owner and submitter. Their replies refresh the existing eligible review audience. | Design and review |
| Deadline | Current owner or unfinished task assignee. Once on the due date in UTC and once when overdue. No daily repeats. Remove when the date is cleared or the work ends. | Relevant requirement or tasks |
| Following | Latest audit event on a favorited requirement by someone else, only after the follow begins. Unfollowing removes it. Show author and action without copying message content. | Requirement activity |

## Interface and verification before implementation

Use the established sidebar bell with a personal unread count, close to the project work list. In **我的通知**, put **全部** and **未读** before a reason selector and **全部已读**. Use an aligned, compact list. Each item shows an icon and reason, read state in text, time, work key, title and context. A row opens the existing requirement tab and marks just that notification read. A separate control marks it read in place. Show useful empty, loading, error, stale, no-match and retry states. Collapse the same reading order at narrow widths. Preserve keyboard focus and use existing color tokens, controls and dialogs. Confirm a bulk read with the number across all filters and pages, scoped to the current project and member. A new message arriving during confirmation remains unread.

Exercise a standalone interactive prototype first, on desktop and 320 px, in light and dark themes. Inspect the rendered layout and verify keyboard use, wrapping, paging, filters, focus recovery, confirmation, failed writes and concurrent arrivals. Repeat against the real service with isolated accounts and a fresh demo.

## Consistency and privacy

Maintain compact SQLite rows alongside existing writes. Catch up existing requirements at startup. Track only changes to followed requirements through the indexed favorites and audit tables. A private read table follows each immutable notification ID and its deadline phase. Acknowledgments use the normal member command transaction and request replay protection. Bind bulk reads to the member, project, visibility policy, latest visible ID and UTC date captured by the view. Never acknowledge a replacement or a later deadline phase. A role change must take effect on the next authenticated read. Keep personal choices out of the project audit log and subscription queue.

Use the existing workspace refresh for unread counts. Fetch a bounded page on demand, consulting current requirement titles only for that page. Validate role parity, project isolation, deadlines, stale receipts, out-of-order reads, idempotency, restart, upgrade and rollback. Check the count query against a large unrelated workload. Reading an item cannot grant access to its destination.
