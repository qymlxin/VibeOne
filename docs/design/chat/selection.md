# Processing a selected passage

[简体中文](selection.zh-CN.md) · [Prototype](selection.html) · [App grants](apps.md) · [Manual intake](intake-bridge.md) · [Text selection](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#textFieldSelection)

Show a message action only when a trusted App with selection.read is active. Replace the outward-facing icon with scissors. A review sheet opens with one editable text field, UTF-16 length, a selection-only crop, a clear option and the requesting command's name and description. Use actual selection offsets on this single field. Disable cropping a collapsed or stale range. After trimming focus the field and show the final length. Reject invisible control characters for direct transfer, and keep the text editable on errors. A command receives only the reviewed text and project ID when explicitly invoked. Clear on dismissal or after success.

Only the optional excerpt App applies the intake size limit and builds a local CloudEvents file. Preview before download. The trusted operator independently chooses whether to run the intake tool. No upload, link, identity forwarding, collaborator invite, provider call or new Host capability. Never choose a destination automatically. Apply existing same-origin trust requirements.

Verify keyboard and pointer selection including surrogate pairs, refusal, manual retry, cancellation and empty state. Confirm the actual downloaded artifact contains only reviewed data with a new identifier. Disable the App and confirm its action disappears. Use both themes down to 320 px.
