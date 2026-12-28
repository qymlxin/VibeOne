# Personal notes, snippets and simple tables

[简体中文](journal.zh-CN.md) · [Interactive prototype](journal.html) · [App list](app-shelf.md) · [Local storage](personal-apps.md)

[Searchable notebooks in Joplin](https://github.com/laurent22/joplin/blob/dev/README.md) inspired a short list with search across titles and contents. Use the existing Web workbench sheet, palette and focus ring. Leave the four-bar identity and navigation to the workbench. This optional App can run in a browser or an Electron workbench with an available local store. An ephemeral browser session may lose its data on exit.

## Interaction

- **打开随手记** opens an empty, loading or populated panel. Use a compact search input, filters for all, notes, snippets, tables and favorites, followed by create buttons. Show favorite items first, then recent edits, eight per page. Search the title, text, column headings and cells. Keep the applied filters when returning. Distinguish no matches from an empty notebook. Wrap controls in a 320 px viewport and keep titles and long strings inside the sheet.
- Open a title to edit one record. Use a labeled name, body and favorite control. Preserve whitespace in text and use a monospace editor for snippets. For a table use [column headings](https://www.w3.org/WAI/tutorials/tables/one-header/) and named cell inputs, with keyboard-accessible horizontal scrolling inside the grid. Allow adding and removing rows and columns with confirmation before dropping filled content. Every cell is plain text. There are no formulas or embedded HTML.
- A deliberate copy action opens a read-only field with the body or tab-separated table. Select this field for the user to copy with a system command. Never read or write the clipboard. There is no composer, send, upload, share or network path.
- Mark changes as pending until a successful save. Block empty names and bodies or empty tables. Confirm deleting a saved record or discarding edits inside the panel. State that closing the outer sheet discards unsaved edits. During loading or saving, disable conflicting controls and show progress. Use named controls, visible focus and text for failure and status. Check dark and light modes, narrow and wide layouts, keyboard editing, no results, cancellation and conflict in the prototype before implementation.

## Package and recovery

Stage `examples/chat-plugins/journal` as `dev.vibeone.journal` through the reviewed catalog. Its sole grant is `storage.local`. The command opens the detail panel and starts an explicit `storage.read`. Every `storage.write` includes the last reviewed revision. One versioned document contains up to 256 entries. Titles allow 100 characters, note and snippet bodies 64,000. A grid has up to eight columns, 40 data rows and 400 characters per cell. The aggregate 512 KiB JSON limit takes precedence. The account, project, browser origin and App delimit the data. Do not use this local plaintext store for sensitive information.

Keep drafts after a collision, unavailable storage or quota failure. On conflict the user may reload the saved version while keeping the current edit as a new unsaved copy. A list action can reload and retry against the newer record. Never overwrite an unreadable schema or expose arbitrary error content. Closing the sheet drops transient state and ignores stale callbacks. Disabling preserves saved entries. Erasure requires the separate disabled-App confirmation in the catalog. Other Apps and chat remain available. Verify these guarantees with a fake SDK bridge, a disposable browser profile and concurrent writes.
