# Organize the project rail

[中文](organization.zh-CN.md) · [Prototype](organization.html) · [Original behavior](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md)

The React client already owns project, session and member navigation. Keep ordering in the same view so keyboard users, viewers and mobile drawers can organize the same records even when all Apps are disabled. Neither Host needs a new route, privilege or dependency.

- Use a stable two-character project monogram and a separate pin control in the switcher. Keep the current indicator and searchable project ID. Display pinned projects, the current project, up to six recent visits and other projects once each. Read only the authorized profile. Do not request native directory metadata from a web page.
- Member rows have a local pin and display group in an overflow action. Conversation management offers the same group editor. A short label can be reused, replaced or cleared. The last removal dissolves the group. Pins take priority while preserving the label. Group headings toggle by keyboard and pointer with an item count. Conversation pins retain the existing Host command. This has no effect on memberships, prompts, App grants or dispatch.
- Store bounded identifiers, labels and order per Host origin and user. Separate display groups by project. Unknown IDs cannot produce rows or group suggestions. Storage denial preserves this window’s state and shows a warning. A temporary desktop partition lasts for one run. Never write chats, credentials, paths or file data to this preference.
- Test sparse lists, long names, empty filters, invalid labels, detail dismissal, pin/unpin and restoration, isolated viewer and project state, storage failures and both themes down to 320 px. Follow the workbench loading and retry states.
