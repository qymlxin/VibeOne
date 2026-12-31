# One desktop, a choice of Hosts

[简体中文](one-desktop.zh-CN.md) · [Host contract](host-v1.md) · [Local write consent](personal-write.md) · [Distribution](distribution.md)

## Scope

The released [0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) remains a two-client image. New builds place only `VibeOne.app` and the Applications link on the volume. Keep one identity and the existing four bars. Preserve the standalone clients for separately operated Hosts. This supersedes the startup and native runtime packaging portions of [quickstart](personal-quickstart.md), [manual launch](personal-launch.md) and [retention](personal-retain.md) for new desktop builds. The Rust and Go Hosts, SDK-only policy, access grants and plugin contracts remain independent.

## Choose, use and switch

A trusted offline window appears before initializing a Host or inspecting installed commands. The prototype on branch `prototype/one-desktop-entry` compared a pair of actions, a segmented picker and a list. Use the segmented picker, variant B, to show both destinations while keeping a single primary action. Keep the current light and dark surfaces, four-bar mark, blue primary button and keyboard focus ring. Show local use first. An explicit remote choice reveals one address field, a sign-in hint and an inline error. Accept HTTPS origins and loopback HTTP. Reject credentials, paths beyond the origin, queries, fragments and invalid ports. Do not accept a destination from deep links, process arguments, plugins, remote pages or a saved session.

Keep browser access under local options. Retain normal web mode and the independent opt-in to save desktop preferences, Notes and Board in plaintext. Require a fresh `KEEP` before every retained session. Show the loopback location and how to sign in without revealing the key. Projects and chat remain in the original local data directory. No local SDK grants in web mode.

Switch from the native app menu and a keyboard shortcut. Display the current connection. Cancel leaves the original window alive. Before switching, warn about unsaved work, terminal shutdown and revocation. Keep a single operation pending. Stop the worker, revoke its grant, wait for tool cleanup and accepted writes, save approved data and close the owned Host. Retire the old window and session. Start a fresh window with a new nonpersistent partition for the selected Host. Handle late callbacks, collisions and failure with a retry or a different choice. Never silently connect to another Host. Quitting cannot stop a remote service.

Keep each tool profile separate. Remote chat has no personal preload, owner header injector, local agent grant or local database initialization. Native tool access still requires the isolated, user-operated tools panel. Mode selection and permission management stay in the trusted desktop process. Plugins cannot modify them. See [Electron security](https://www.electronjs.org/docs/latest/tutorial/security), [memory sessions](https://www.electronjs.org/docs/latest/api/session) and the [VS Code connection workflow](https://code.visualstudio.com/docs/remote/ssh).

## Agent readiness

Keep the two original JavaScript SDKs. Exclude platform CLI packages, npm and the component installer. Use the official [Codex SDK](https://developers.openai.com/codex/sdk/) option `codexPathOverride` and [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) option `pathToClaudeCodeExecutable` only in the respective adapters for a local activation. Standalone nodes keep their existing configuration. The desktop checks installed commands without executing them. Never import shell profiles, inspect credentials or use another transport. Check the executable and target on selection and before use. Reject unsafe permissions, project paths and unexpected replacements. Accept runtime locations only from the trusted process. No keys or paths from a conversation or project plugin.

Show detected or missing independently for each command. A missing agent is unavailable. Link to the fixed [Codex CLI](https://developers.openai.com/codex/cli/) and [Claude Code](https://code.claude.com/docs/en/setup) installation pages only on request. Offer a rescan and let users continue without AI. No automatic download or login check. Codex handles its own login. Keep Claude's per-activation developer key and separate session home per [Anthropic's requirements](https://code.claude.com/docs/en/agent-sdk/overview). No provider tokens, relay or subscription sharing. Do not migrate credentials or silently remove previous installations.

## Acceptance

- Exercise the offline picker and local agent settings with keyboard navigation, narrow widths, both themes and empty, loading, cancellation and error states. A mode selection cannot grant code writes.
- Check the private activation message, SDK factories and worker cancellation with disposable executable fixtures. Confirm a missing or replaced program cannot fall back to a bundled one. Exercise normal standalone node paths independently.
- Test the packaged app with an empty home, remote-first access, local and remote round trips, a busy port, revoked writes and both browser modes. Confirm preserved data and profiles, no real account, no model request and clean exit.
- Reopen the DMG read-only. Check its root, contents, signatures, architecture, icon and absence of embedded agent runtimes. Measure compressed and expanded sizes separately. Do not change the version for this iteration.

## Release presentation

Follow [Dimo releases](https://github.com/DimoADE/Dimo/releases) with a neutral version title, full Chinese and English sections, changes, fixes and platform downloads. Give both languages installation, signing, verification and upgrade guidance. Check narrow screens and each link. Label files by use in both languages. Existing tags and asset names, IDs, URLs and contents remain unchanged. Only describe features shipped in the named version.
