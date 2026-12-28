# Project delivery measures

A product owner preparing a delivery review needs to see what closed, how long it took, which work needs help and which records support each claim. Add one **交付度量** action in **发布中心** for product members and administrators. Keep the release navigation active on the report route. Preserve the existing approval, incident, audit and AI boundaries. This report is read-only and local to one project.

## Evidence and scope

The [Kanban Guide](https://kanbanguides.org/the-kanban-guide/2025.5/) distinguishes work in progress from finished work. [GitLab value stream analytics](https://docs.gitlab.com/user/group/value_stream_analytics/) pairs explicit start and end events. [Apache DevLake](https://github.com/apache/devlake) illustrates checking [issue durations](https://devlake.apache.org/blog/DevLake-Playground-How-to-explore-your-data/) against source data. [DORA](https://dora.dev/guides/dora-metrics/) uses commit-to-production and deployment-related failure data. VibeOne lacks verified causal links for all deployments and incidents. Use the following project measures without DORA labels, rankings or targets.

- Cover the last 7, 30 or 90 UTC dates including today. Start at 00:00:00.000 UTC on the first date. Include the capture instant. Use the end of each interval for inclusion even if the start was earlier. Keep elapsed time in milliseconds. Median averages the center pair when needed. P90 uses the value at the ceiling of 90% of the valid sample count. A missing interval contributes to the completed count and the missing count only. Never substitute zero.

- Pair `requirement.create` with `release.close` in the same project's audit log by requirement. This covers creation through final closure, including non-production projects. Pair `incident.report` or `incident.firing` with `incident.resolve` or `incident.resolved` by incident. Measure time observed by the workspace. Resolution-only alerts lack a start. Missing, duplicated or reversed endpoints do not supply durations.

- Inspect each historical production release's own attempts. Count deploy and rollback receipts separately, one per attempt. Attribute a valid terminal receipt to `receivedAt`. A successful deployment can also have a later successful rollback. Compute success share over confirmed successes and failures only. Surface unconfirmed attempts by dispatch request time. Skip approvals, non-production stages and attempts outside the period.

- Independently count all unfinished requirements by present stage. A past due date precedes today's UTC date. Count distinct requirements directly linked to one or more open or acknowledged incidents as a specific blocking signal. It is a subset of risk, without guessing dependency or environment blockers. Overlap with overdue work is possible. Count active incidents separately, even when unlinked.

## Data and freshness

Expose a rate-limited member GET at `/api/projects/{project}/flow` with strict day, detail scope, optional stage and offset. Return a complete summary and one page of 20 projected IDs, timestamps, outcomes and durations. Include one revision for the project audit position, period and UTC date. Require the revision for later pages and reject changed snapshots. A refresh resets paging. Keep project and session boundaries in browser query keys. Reject unauthorized or unknown parameters before reporting.

Use project-scoped audit aggregation, the indexed `requirement_queue` projection and active incident status lookups. Only inspect nested releases for released requirements updated since the start. Avoid decoding all aggregates. No schema change. Use strict response fields and explicit limits. The JSON download contains the visible summary and selected detail page with scope, offset, total, capture time and demo flag. Exclude titles, names, bodies, artifacts, destinations, URLs, prompts, notes, credentials and external links.

## Interface and validation

Use the release page action and the existing compact toolbars. Align the UTC period switch, refresh and explicit summary-plus-page download. Follow with a quiet four-column strip for delivered requirements, production deployment, rollback and incident resolution. Each number leads to a labeled evidence list. Distinguish missing reports from real zero counts. Show current work below, using a horizontal bar per stage with adjacent counts and selectable overdue or incident-linked breakdowns. Include a separate control for all active incidents. Retain exact numbers without color. Show a short expandable methodology. Details lead to the requirement or incident. Restore keyboard focus to the detail list on drill-down.

At narrow widths use two summary columns, move values below labels and wrap IDs. Test the interactive prototype in both themes across 320–1440 px with keyboard selection, zero and partial records, paging, stale suppression, refresh failure, denied access and JSON review. Repeat critical interactions against the API. Cover UTC boundaries, incomplete or reversed intervals, retries, production classification, project isolation, query plans, role checks and bounded export.

### Entering and leaving a drill-down

Use **发布中心 → 交付度量** and a single return action. On a requirement with a blocking signal, open its delivery tab where linked incidents are listed. Open the same tab for production attempts. Other requirement rows open the overview. Incident rows search by their full ID. Disable evidence navigation and export if a refresh fails. When data changes during navigation, discard the previous selection and restart at the first page on explicit refresh.

A receipt with a missing, invalid or earlier timestamp than the dispatch request cannot prove a timely terminal outcome. Keep the attempt in the unconfirmed category using its request time. Exercise the signed dispatch and authenticated receipt routes on loopback. Repeating an accepted receipt must not multiply an attempt. A completed rollback must leave the earlier deployment in the production count.
