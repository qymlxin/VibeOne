# Find my notifications across company projects

[Project membership](projects.md) · [Personal notifications](notifications.md)

A reviewer or on-call engineer may belong to several projects with different roles. Keep the membership list already returned by the browser session. Follow the grouping used in the [GitLab To-Do List](https://docs.gitlab.com/user/todos/) and the separation of projects in [Plane](https://github.com/makeplane/plane). Preserve the [modal keyboard pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).

## Switcher

Keep the existing sidebar action and dialog. Give the current project priority and a check mark. Search names or codes locally. Show six matches at a time with range and previous and next actions. Keep two sibling controls per row. The name opens the requirement pool. The bell opens that project's personal notifications without marking anything read. Under the name, show nonzero unread groups for reviews including findings, incidents, deadlines and other reasons. These count notifications and can describe the same requirement. Zero is a confirmed result.

Use the existing surface, theme, dividers and focus color. On small screens let names wrap and details reflow. Keep both actions usable for every listed project while loading or after a failed refresh. Hide old numbers, show a shared status and offer a retry. Clear search in one step and keep focus in the dialog. Empty search results make no request. Check both themes from 320 to 1440 pixels, Esc and focus return, paging, stale responses and long names before wiring the app.

## Data boundary

While the dialog is open, a single rate-limited browser request per visible page lists at most six distinct project codes. Require the current session cookie and its matching revision, no API tokens or member selection. Authorize the entire selection against live membership before querying counts. A mixed selection with any missing membership fails as a whole. Reuse the eligibility and read-receipt expressions for the current UTC day, including role separation. Return only the requested identifiers and integer counters. Do not return work identifiers, titles, actors, queries or customer content. No writes, background scanning, persistent cache, new permission or shared inbox.
