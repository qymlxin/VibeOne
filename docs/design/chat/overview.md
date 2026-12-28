# Cross-project activity in one bounded read

[中文](overview.zh-CN.md) · [Prototype](overview.html) · [Read workloads](load.md) · [Host v1](host-v1.md)

The original Home requested a complete space per project every 12 seconds. Each response included all Agent roles, archived rows and memberships. Keep the selected space for the rail. Replace the Home fan-out with a single authenticated read for visible titles and counts. The trusted Host already owns authorization and the session index. No App receives this data, no schema change, provider access or new service is needed.

## Contract and cost

GET /v1/me/activity/{filter}/{page} takes all, active, waiting or recent and a zero-based page in canonical decimal form from 0 to 999999. No query, body, node, device or receipt key. A primary user sees only assigned projects including read-only roles. Resolve personal projects inside the read snapshot. Archived and inaccessible sessions never contribute to items or counts.

Return {counts:{active,waiting,recent},items:[{project,id,title,updatedAt,active,paused,queued}]}. Active wins over waiting. Waiting includes all other paused or queued rows. Recent includes the remainder. Use a stable priority, newest update first then project and session ID in ascending byte order. Return up to 24 rows, retaining counts on an empty page. Pagination reflects each fresh snapshot. Concurrent moves may shift page boundaries. Bound the read by the existing history reader budget. Project and count without fetching prompts or profiles via [SQLite](https://sqlite.org/lang_with.html) and [PostgreSQL](https://www.postgresql.org/docs/current/queries-with.html) common table expressions.

## Client and checks

The existing Home heading, new conversation action and category headings surround a wrapping status filter with totals and a compact row per conversation. Enter opens the session in its project. Use named previous and next buttons. The first page refreshes while visible. On later pages use manual refresh to avoid shifting rows while reading. Key [the query](https://tanstack.com/query/latest/docs/framework/react/guides/paginated-queries) by authorized profile, filter and page. Show loading, empty selection, stale page, offline and retry without displaying stale data in another scope. Preserve all drafts. Test keyboard, 320 px and desktop themes, viewer and personal archives, no message bodies, consistent counts, rollover and one HTTP request per refresh across both runtimes.
