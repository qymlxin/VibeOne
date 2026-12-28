# Tabs and reference reading

[简体中文](parallel.zh-CN.md) · [Prototype](parallel.html) · [Workbench](continuity.md) · [History lookup](locate.md) · [Mira layout](https://mira.pro/docs/layout)

Keep up to eight recently opened conversation tabs per project in the current authenticated window. Store only session identifiers in memory and resolve the title through the current project index. Closing a tab removes a shortcut. No archive, draft loss or run cancellation. Remove missing and archived tabs. Use arrows, Home, End and Delete for tab focus and selection. Long rows scroll horizontally. Hide the strip for one tab.

An explicit reference action lets the user pick another active conversation of the same project. On wide screens show a second reading pane in place of details, on small screens use a dialog. Use only the ordinary history endpoint and a bounded, replaceable window of 40 turns. Show sender, member, status and plain text. Allow scrolling, returning to current records, paging, switching focus and copying an explicit quote into the primary draft. No second composer, SDK state, background jobs, plugins, automatic forwarding or extra permissions. Close when a target disappears, is archived or the project changes. Switching conversations does not share SDK contexts.

A user can copy a reviewed quote into a fresh conversation. For a cancelled, interrupted or failed turn, offer to restore just the text and original recipient to a draft, with a warning when images, effort or group assignments require manual reselection. Change nothing if the recipient is unavailable. Keep existing drafts and ensure empty or oversized references fail clearly.

Test switching tabs with two drafts, close and reopen, cross-project isolation, paging, rapid dismissal, stale targets, unavailable history, archived and read-only cases, no automatic sends, keyboard focus and both themes down to 320 px.

## Review before recovery

Use a labeled textarea, explicit destination and separate confirmation. A quote starts in the new-conversation form. A restore appends to the active draft after warning that the original single member will receive the combined text and any existing draft attachments. Existing draft effort stays in place. The old task is never resubmitted. Check the 32,000-byte limit after combining. A disabled or missing member blocks recovery. Cancel leaves both conversations untouched.
