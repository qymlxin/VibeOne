# Manual macOS launcher

[简体中文](personal-launch.zh-CN.md) · [Original startup](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts#L124-L204) · [Rust Host](local-host.md) · [Desktop](../../../clients/desktop/README.md)

## Current source

Choose **本机运行 → 使用本机网页模式** in [VibeOne](one-desktop.md). Electron starts Rust after selection and stops that child on switch or quit. Open a browser from the Connection menu. The desktop and the browser each require an explicit login. Confirm `KEEP` separately for retained desktop data. The independent launcher below remains a compatibility test.

## Published 0.5.1 and manual ZIP

For browser access or separately managed execution, copy the entire **VibeOne Connect** folder from the DMG. For the self-contained app see [personal desktop](../../guides/personal-desktop.md). The embedded app uses an ad hoc signature and has no Apple notarization. A Finder double click on **Start Local Web.command** starts the bundled Rust Host and then the workspace desktop. The same Host also serves a browser. The startup script owns the child processes. Electron, the Host, and the offline workspace tools retain their current responsibilities. No changes to the chat UI, renderer privileges or SDK process. The optional folder includes neither an execution node nor a model login.

Use the existing login view and its light, dark and keyboard states. The terminal stays open, prints the local URL and owner key path, and explains how to stop. The user manually enters the owner key. Closing the desktop leaves the Host available until Ctrl+C in the launch terminal. To reopen after stopping, use the same command. Save editor drafts and finish active work before stopping. The terminal must never print the keys.

## Validation

Use an isolated home, a path containing spaces and an unused loopback port. Initialize a new private directory once at ~/VibeOne-personal-v1. Reject a bad existing directory, links and a busy port without falling back to an unrelated Host. Pass only an allowlist of environment values, give Electron a dedicated user data directory and use a stable loopback origin on port 4331. Require the bundled server's own readiness line and successful health response before opening the desktop. Shutting down targets only this run's children. A second launch cannot stop the existing Host. Exercise restart, retained state, failure, close and cleanup with a substitute window, then check the real packaged client separately. Verify the archive and checksum.

## Optional local data

The lifecycle above describes the default launcher. The [retained mode](personal-retain.md) requires `Start Local Web and Keep Data.command`, a fixed port and explicit confirmation per launch. Quitting normally saves the limited local records and stops the supervised Host. Both modes use the same persistent personal project history. The optional folder includes the [eight-App catalog](catalog-kit.md) without granting trust. See the [node setup guide](node-setup.md) before starting any live work.
