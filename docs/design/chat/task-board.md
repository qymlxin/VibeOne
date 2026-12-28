# Personal task board

[简体中文](task-board.zh-CN.md) · [Interactive prototype](task-board.html) · [App list](app-shelf.md) · [Local storage](personal-apps.md)

The local board uses the filtered work-item list pattern from [Plane](https://github.com/makeplane/plane/blob/preview/README.md) and status groups inspired by [Obsidian Kanban](https://github.com/community-archive/obsidian-kanban). Tasks here describe the user's own work. They cannot schedule execution, create tickets, respond to approvals or affect another person.

## Workflow

Keep the existing Web workbench sheet, theme, focus treatment and four-bar identity. **打开事项看板** opens a compact stack of three groups for pending, in progress and done. Use group names and counts, compact labels, secondary due date and text previews, and visible controls for editing, advancing or reopening. Stack groups vertically to fit a phone and the 460 px sheet. Wrap actions without truncating essential dates or the current status. Use a text filter, status controls and an optional deadline filter. Sort dated work by nearest date followed by undated work, with most recently updated first on ties. Page at 12 matches.

New tasks accept a title, optional notes, initial status and an optional [local calendar date](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/date). Use the same fields for editing. Indicate today or overdue with words as well as color. Completed items never count as overdue. Show a focused, read-only text version of one item on request. A system copy command is the user's decision. Do not access clipboard APIs or any messaging or sharing interface.

Indicate loading, empty, filtered, saving, saved and failed states. Confirm deletion or discarding dirty edits in the panel. Explain that closing the outer sheet clears unsaved data. After a failed save keep the editor intact. If another tab has made a change, allow a reload that preserves the user's draft as a new unsaved copy. A failed status change stays at its prior value until reloaded or retried. Test keyboard-only controls, date selection, counts, cancellation, transitions, narrow and wide layouts and both themes in the prototype.

## Local ownership

The optional standalone App at `examples/chat-plugins/board` is `dev.vibeone.board`. It runs in a browser or Electron workbench with local storage. Only `storage.local` is requested. A user command opens the detail panel and reads one versioned record through `storage.read`. All saves include the current revision in `storage.write`. Never overwrite unreadable data. Limit records to 300 tasks with 100-character titles and 16,000-character descriptions. The overall JSON limit of 512 KiB takes precedence.

The data belongs to the current browser origin, account, project and App. Keep sensitive content out of the plaintext store. Temporary sessions may lose data on exit. Closing the sheet or unloading drops transient edits and ignores stale callbacks. Disabling preserves saved data for explicit removal from the catalog. Chat and other Apps keep working. No provider access, Host operations, timers, notifications, conversation data or other permissions. Verify with a synthetic SDK bridge, the isolated Web workbench, conflicting writes and disable and re-enable checks.
