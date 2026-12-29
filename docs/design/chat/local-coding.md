# Local coding workspace

[简体中文](local-coding.zh-CN.md) · [Prototype](local-coding.html) · [Changed file](local-coding.html?edit) · [Loading](local-coding.html?loading) · [Connection error](local-coding.html?error) · [Decision](../../adr/0005-personal-first.md)

## Write the goal first

Keep the four bars, project history on the left and the tools on the right. Use a reading column about 680 pixels wide. Show the project, a spacious draft field, agent access and a blue new conversation action. Offer local tools through the existing panel toggle only when the desktop bridge is available. Keep agents, presets and groups in the directory and creation flow. Viewers retain a read-only empty state.

Four prompts help explain code, debug, review changes and clarify a requirement. Append text and refocus. Empty sessions share these prompts. Preserve existing drafts, recipients and effort. Keep kickoff text in memory for the current connection and project only, outside network requests and browser storage. Respect input composition. Enter adds a line, Cmd/Ctrl Enter opens creation and Escape returns. Transfer the draft only after confirmation and the creation receipt. Preserve it after cancellation, errors and the 32,000-byte limit. Only an explicit send may enqueue a turn or use a model. Preserve the first-agent flow for Claude-only users.

## Review in the editor App

Local tool and agent directories have separate grants. Put files, editing, Git and the terminal first. Reuse `workspace.read` and `workspace.edit`. No new renderer file interface, remote file access, clipboard monitoring or automatic sync. Disabling the editor leaves chat, terminal and other authorized Apps available.

Offer a diff for changed files. Reuse the comparison view with the originally opened text first and the proposed bytes second, including CRLF. Use bounded plain text for large files or newline-only changes. Preserve the caret and dirty state on return. Native confirmation and conflict checks remain mandatory. A refusal or error preserves the draft. Explain read-only, oversize, busy and failed states. No file is sent to an agent.

## Checks

Use the existing light and charcoal palette, one blue primary action, fine borders and visible focus rings. Wrap at 320 pixels and keep long lines inside their own scroll area. Use Playwright for themes, empty, oversize, offline retry, focus, prompts and cancellation. Test editing, review, refusal, conflict and saving in a disposable Git repository. Use doubles for all model activity.

A sheet restores its trigger when closing leaves focus on the document. If the user has already returned to a field or opened another dialog, keep that newer focus. Check an immediate keyboard retry after a rejected create using both shortcuts. The draft must stay intact.
