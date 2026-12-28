# Local project skill documents

[简体中文](desktop-skills.zh-CN.md) · [Interactive prototype](desktop-skills.html) · [Original skill selection](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/composer-interactions.md) · [Local tools](desktop-review.md)

## Scope

Ship an optional `skills` panel in the offline desktop tool catalog. Its only permission is `workspace.skills`. It starts disabled and may be left out of the build. Keep the [Agent Skills document format](https://agentskills.io/specification) and distinguish the two project sources in [Codex](https://learn.chatgpt.com/docs/build-skills) and [Claude Code](https://code.claude.com/docs/en/skills). The [public examples](https://github.com/anthropics/skills) illustrate the file structure. This viewer makes no claim that a provider recognizes or trusts a document.

Inspect only `.agents/skills/<name>/SKILL.md` and `.claude/skills/<name>/SKILL.md` directly under the selected, trusted project. Do not search parents, subprojects, home directories, global configuration, Agent installations, commands, scripts or neighboring files. All packaged local panels share one reviewed offline view. The separate network chat, web preview and model node cannot read these results. There is no install, execution, settings, SDK call, upload, clipboard API, composer insertion, automatic send or sharing action.

## Interaction and trust

1. Choose a trusted project with the existing directory picker. Enable 项目技能 and open it. This makes no file request. **列出项目技能** asks the owner in a cancellation-first native dialog to approve the exact directory. Inspect up to 50 entries at each source. Return names, source and temporary opaque choices. No document text is read for this list. Partial, empty, loading, cancellation and error states are explicit.
2. Filter names locally. Show the source on every row, including duplicates. Focus the search field on success. Down arrow moves into the results, Enter on a button requests a preview. A second native dialog names the exact relative document under the authorized root. Read only this choice if the current user, project, conversation, directory, enabled App and file identity still match. Reject stale choices and require a new list after revocation. Keep no history of these readings.
3. Show the folder name, source, description and Markdown source as plain text in a read-only field. Only decode a bounded, simple frontmatter description or indented text block. Use a fallback when unsupported. Never interpolate variables, construct links, follow references or render markup. One button selects the text for a manual system copy. Escape or Back returns focus to the prior result and clears the document. Clear sensitive view state on hiding or unloading. Use the existing accent and high contrast focus ring. Keep labels and status inside narrow split panes.

## File checks

The Electron owner rejects home roots, reserved locations and arbitrary paths. Reuse its serialized approval and revocation boundary. Rust pins the selected directory and walks a fixed depth with [descriptor-relative opens](https://docs.rs/rustix/latest/rustix/fs/fn.openat.html). No general exception to the hidden-file policy. Filter reserved and sensitive folder names. Reject symbolic links, hard-linked files, special files, changes of device below the grant, ambiguous names and stale identities. Accept a single nonempty, complete UTF-8 document of at most 64 KiB. Block binary controls, invisible directional characters and recognizable credential markers before returning text. Return generic failures without document fragments. These checks cannot identify every secret. Use only reviewed checkouts with no sensitive contents.

The prototype uses invented documents and simulated dialogs. Verified both themes at 320, 540 and 920 px, keyboard operation, manual selection, duplicate names, empty and no-match states, cancellation, changed files and blocked previews. Follow with Rust fixtures for each path boundary, isolated IPC tests for cancellation, stale selection and revocation, and a disposable Electron profile for focus, cleanup, filtering and packaged builds.
