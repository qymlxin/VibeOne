# Compare two revisions during design review

[简体中文](design-comparison.zh-CN.md) · [Workflow](product.md) · [Review findings](review-threads.md) · [Task coverage](criteria-map.md)

A reviewer who returned the mobile checkout design needs to see whether the next submission preserves discounts when an address changes. [GitLab version comparison](https://docs.gitlab.com/user/project/merge_requests/versions/) and [GitHub revision selection](https://docs.github.com/en/pull-requests/committing-changes-to-your-project/viewing-and-comparing-commits/comparing-commits) support reviewing a particular interval. [diff2html](https://github.com/rtfpessoa/diff2html) illustrates side-by-side and narrow layouts. Use the structured records already available to the reviewer. No generated HTML, new runtime dependency, external service or automatic decision is needed.

## Interpretation

The displayed design is the target. Hide the tool if no earlier revision exists. Default to the most recent earlier submitted revision, or the immediately preceding draft. Permit any strictly earlier version as a baseline. Show version, author, submission state and an explicit return decision for that exact design when present. A return at code review does not count. Show only this project's selected requirement. Close the comparison on target or requirement change.

Count solution, validation and risks as separate items. Compare prototype pages by ordinal position, since persisted screens have no independent IDs. Include page type, title, caption, ordered labels and values, action, empty and error states. Show the prototype verification as a separate item with the recorded verdict, actor, time, note, coverage and problems. Keep whitespace significant. Show complete before and after values and visually mark the differing middle between common leading and trailing text. Render untrusted markup as text.

Only compare task plans when both submissions contain a frozen plan. Otherwise explain the missing scope, with no inferred deletions or comparison to current work. Match by stable task ID. Compare title, role, member ID, dependencies and links to criteria. Treat dependency and criterion ordering as immaterial. Exclude completion state, live assignments, proof text and unrelated activity. Count one changed task even if several fields differ.

## Interface and tests

Add a collapsed comparison under the displayed revision's metadata. Follow the [disclosure pattern](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) with an explicit trigger and native selection. Expand into a baseline picker, decision context, counts by area and a change list. Distinguish added, removed, changed and unchanged with text. Show changes first and allow including unchanged records. Stack before and after on narrow widths. Include keyboard return to the picker, empty and partial states, dark theme and long strings. Reuse the validated component for the live screen. Keep signing, findings, AI permissions and the underlying version history unchanged.

Before integration verify the prototype with keyboard and accessibility checks. Then check the comparison rules in isolation and in real return, draft and resubmission flows, including a viewer, archived task proofs, stale navigation and prior data with missing snapshots. A fresh demo will use VO-127. Existing demo databases stay untouched.
