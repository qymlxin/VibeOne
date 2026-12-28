# Local text snapshots

[简体中文](artifacts.zh-CN.md) · [Interactive prototype](artifacts.html) · [Local desktop tools](tools.md) · [Original capture receipts](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/artifact-capture-receipts.md)

A local artifact is a point-in-time text snapshot explicitly saved in the Files App. Keep the existing desktop pane, with no changes to browser chat, Host, SDK nodes or the source repository. The Files App requests its existing workspace read and artifact permissions. Switching it off closes its views and revokes access. Snapshots persist on this computer until removed.

## Interaction

Show a compact list, newest first. Each native [disclosure](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details) shows a relative path, local capture time, stored byte count and any truncation. Read a single body on expansion, show it as plain selectable text with bounded scrolling, and release it on collapse. Keep the refresh button and reserve space for waiting, empty, recoverable error and saved-count states. Use the existing palette, compact dividers, keyboard focus rings, wrapping paths and a muted privacy note.

The expanded row offers deletion of just that copy. Confirm in a native dialog naming the path and time with cancel as the default. Explain that the source remains unchanged. A failure leaves the item available for retry. Update the list after success. Releasing a directory with snapshots presents a separate confirmation showing the count. Offer cancel to return and delete individual copies, or explicitly retain them and unlink. Unlinking an empty directory needs no prompt. The prototype simulates both dialogs without file access.

## Storage and boundaries

Use a private, per-directory JSON metadata index in the desktop profile, separate from the bounded UTF-8 bodies. Each root accepts up to 50 snapshots, each up to 256 KiB. List calls return metadata only. One-item reads and deletes accept only an opaque key resolved through the current index. Validate the calling project, account, conversation selection, enabled plugin and directory identity again after asynchronous work and confirmations. A retry with the same key and path reuses the saved text even if the source has changed. Reject a conflicting path.

Serialize changes, publish records by atomic rename and handle failed writes without presenting partial snapshots. Only internal IDs may form storage filenames. Refuse links, invalid IDs and substitutions. No workspace path is a deletion target. After unlinking, keep the original opaque identifier for retained copies without keeping access active. Only a fresh system picker grant matching the same canonical path, device and inode within the same origin, account and project can restore that identifier. A replacement directory receives a new one.

This local collection uses private file permissions and plaintext storage. It has no server sync, export, automatic expiry or guarantee of forensic erasure. Test replay, isolation, replacement, retention, cancellation, stale results, independent deletion and unchanged sources with disposable data. Check both themes and a narrow panel in Chrome, then confirm the actual packaged desktop using the existing disclosure interaction.
