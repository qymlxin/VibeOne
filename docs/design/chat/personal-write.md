# Personal desktop · permission to edit code

[简体中文](personal-write.zh-CN.md) · [Interactive prototype](personal-write.html) · [Startup](personal-quickstart.md) · [Desktop grants](desktop-grants.md) · [Decision flow](decisions.md)

## One product

Show **本机模式** next to the original four-bar mark in the desktop setup and project indicator. Identify the connected Host in settings. Use **退出 VibeOne** for the native app and **断开连接** for standalone clients. Keep existing bundle IDs, files, personal data directories, explicit confirmation and the local settings boundary.

## Interaction

The personal Mac app starts read-only. The dedicated empty directory stays read-only. Choosing an external folder reveals an unchecked option beneath the path. It requests editing for the selected engines in one project for this activation. The action changes to **核对写入权限**. Changing directories, engines or credentials, refreshing, cancellation and failed starts clear that choice. Show errors inline, restore keyboard focus, keep the footer visible on a narrow or short screen and use the existing light and dark palettes.

Use a native [Electron confirmation](https://www.electronjs.org/docs/latest/api/dialog) before launching. Show the project name and ID, full path and selected engines. Default and Escape cancel. Warn about deletions, lack of rollback, prior backup, charges and the scope of new messages. A cancelled write request never starts any worker. Active settings show permission status. The native window title identifies the writable project until revocation. Stop or quit to revoke. Start a new conversation after changing directory or permission. Existing context bindings include the access mode.

## Authority

Only the offline settings window may request this review. The chat bridge can already open settings. It gains no ability to select paths, edit files, accept a grant or read credentials. Retain the existing separation from the desktop Editor, terminal, browser Host, Go service and independent worker settings. A server flag, job, plugin or stored preference cannot enable personal writes.

Use an external, trusted checkout with a real `.git` directory. Capture filesystem identities in the main process. Recheck project and directory before and after the dialog, before grant handoff and in the worker. Reject links, private application data and changed identities. Deliver only the reviewed identities over the worker's private launch channel. A bare edit flag is invalid. Apply the existing workspace scan, immutable per-session root, heartbeat checks and Rust grant generation. Old queued tasks cannot become writable. No extra database schema or provider transport.

## Official SDKs

- The pinned [Codex TypeScript SDK](https://developers.openai.com/codex/sdk/) supports `read-only` and `workspace-write`. [Sandbox configuration](https://developers.openai.com/codex/config-reference/) excludes additional writable roots and temporary directories. Keep command tools, web search, network access inside the sandbox and escalation off. A reviewed activation can add, change and delete files without per-file prompts. Never simulate an approval callback. Only the official runtime handles authentication. Review existing local configuration and use an isolated trusted checkout.
- The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/permissions) uses the existing developer key flow. In write mode keep automatic tools at Read, Glob and Grep. For Edit or Write require the existing PreToolUse policy and [canUseTool callback](https://code.claude.com/docs/en/agent-sdk/user-input). Project only the relative path and counts into the existing approval flow. Reject unexpected paths, stale answers and permission rule changes. Never auto-approve a write or enable Bash.
- Stopping interrupts work. Files already changed remain on disk. Review the Git diff and test separately.

## Checks

Exercise keyboard, both themes, long paths, narrow layouts, cancellation, active display, worker loss, folder replacement, read-only restart, mode-bound resumption, SDK options, Claude rejection and approval. Use temporary repositories and synthetic SDK streams. In the packaged app simulate the native picker and confirmation, check the window title, activation and revocation, and never send a model request.
