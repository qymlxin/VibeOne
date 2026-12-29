# VibeOne desktop access point

[简体中文](README.zh-CN.md) · [Host decision](../../docs/adr/0004-chat-hosts.md) · [Workbench and prototype](../../docs/design/chat/workbench.md) · [Migration checks and recovery](../../docs/design/chat/desktop-acceptance.md)

## Run locally on Apple Silicon

Follow the [first-use guide](../../docs/guides/personal-desktop.md). Open **VibeOne-macOS-arm64.dmg**, drag the top-level **VibeOne.app** to Applications and launch it there. It manages its own Rust Host on port 4331 and verifies the current launch over private pipes. Only the chat window connects. Confirm a local project and directory. Agents default to read-only. 0.5.1 allows [explicit edit consent for one activation](../../docs/design/chat/personal-write.md) on a selected Git checkout. The [requirements workspace](../../docs/guides/requirements.md) works without models. The official Codex runtime can use default local authentication. Claude requires an explicit SDK installation and a developer key per activation. Quit stops the worker and Host. No server configuration is imported.

See [build and verification](../../docs/guides/chat-build.md). The apps have ad hoc signatures, no Developer ID, no Apple notarization and no automatic updates. Quit and back up the shared personal data directory before switching launchers.

## Optional connection tools

For additional access options, copy the full [VibeOne Connect](distribution/README.md) folder from the DMG. Keep `runtime` inside it. One image contains all Mac options.

- To connect to a running service, double-click **Connect to Server.command** and enter its HTTPS origin. Sign in once it opens. Return cancels an empty prompt. This launches only the independent client, without starting Rust or inheriting model permissions from the main app.
- To use a browser on this Mac, quit the main app first. Double-click **Start Local Web.command**. The [local web launcher](../../docs/design/chat/personal-launch.md) starts an independent Rust Host and opens the desktop client.

Keep the terminal open. Open `~/VibeOne-personal-v1/owner.key` privately and enter the key at login. Keep the data directory outside all shared workspaces. The browser can connect at `http://127.0.0.1:4331`. A port collision stops startup. A different `VO_PERSONAL_PORT` changes the origin and local workspace bindings. Closing the desktop leaves the Host running. Finish tasks and save drafts before pressing Ctrl+C in the launch terminal. Restart with the same command. The connection tools omit model credentials, the execution node and legacy history. To run queued turns, configure an [official SDK node](../../docs/design/chat/execution-node.md) separately. No Node.js installation is needed to launch the client and Host.

## Local web storage and startup

The default launcher retains the Host's SQLite history. Its chat window uses temporary browser storage. For [local settings and App records](../../docs/design/chat/personal-retain.md) on a private Mac, choose **Start Local Web and Keep Data.command** instead and enter `KEEP` at each launch. Use the fixed loopback port 4331. This mode writes approved appearance preferences, journal entries and board records in plaintext to `~/VibeOne-personal-v1/desktop-local-data.json`. Keep secrets out. Sign in and approve Apps again. A normal quit saves committed changes and stops this instance of the Host. A crash can lose the current session's changes. Closing to an enabled tray keeps the process open.

## Run the independent client from source

Run these commands at the repository root. First serve the current chat Web build from a [personal Host](../../docs/design/chat/local-host.md) or [team Host](../../docs/design/chat/server-host.md). Use Unix with Rust, Git and Electron. The local package was exercised on macOS arm64. Use a trusted Host and a launch environment free of model credentials.

```sh
npm run desktop:prepare
CHAT_ORIGIN=http://127.0.0.1:4320 npm run desktop
npm run desktop:test
npm run desktop:bundle
```

After login, press Cmd/Ctrl J or use 本机工具 in the header. In a conversation add trusted roots with the native picker, then enable plugins per project. Directory selection is remembered separately per conversation. Collapsing keeps tabs alive. Save pending edits before closing the app, disabling a plugin, switching roots or changing conversations. Those actions release the affected tools.

Closing the window exits the desktop by default. For this run, choose **本机插件 → 本机偏好设置 → 启用收起** and confirm. [Tray mode](../../docs/design/chat/desktop-tray.md) keeps your signed-in window and terminals running. Use the system tray or macOS menu bar to reopen, inspect diagnostic counts or quit the desktop. The independent Host continues. Switching projects or accounts clears the setting. Hiding does not lock the session. Desktop notification permission stays blocked.

In the local view the plus button or Cmd/Ctrl K finds enabled Apps and open tabs. Open two tabs and choose 分栏 to pin the current tab. The panes stack below 740 px. Use the divider arrows or drag, double-click to reset, and choose 单栏 to return. Expand the panel to fill the window and press Escape to return. The manager includes a directory check and local appearance, tree and terminal options. App settings apply to new tabs. See [task review and keyboard controls](../../docs/design/chat/desktop-tasks.md).

| Tool                                                        | Permission and limits                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files                                                       | Browse one directory at a time, search names or text and preview up to 256 KiB. [Artifacts](../../docs/design/chat/artifacts.md) are private local plaintext. Use a trusted individual OS account.                                                                                                                                    |
| Changes                                                     | Review 20 recent commits and staged and working patches. For a linked worktree or a standard absorbed submodule choose 关联主仓库 and select the main repository in the native picker. This grants only the required Git metadata. Disable Changes to forget these grants. Hidden, generated and suspected secret names are filtered. |
| [Editor](../../docs/design/chat/edit.md)                    | Enable separately. Open a relative path or search result. Use **预览差异** before saving. Each write needs native confirmation. A conflict keeps your draft.                                                                                                                                                                |
| [File Operations](../../docs/design/chat/desktop-review.md) | Create UTF-8 text in an existing directory, open an approved text editor, or move an owned text file into local recovery. Each needs approval. Limit 256 KiB. Restore only to the original vacant path. Recovery requires the same filesystem. Restore files before deleting app data.                                                |
| Compare                                                     | Record a text snapshot or open a complete artifact. Check the difference with current bytes. Approve replacement of one existing file. A backup is required before publication. The limit of 50 plaintext copies per directory includes backups.                                                                                      |
| Image                                                       | View a static PNG, JPEG, WebP or GIF preview. Limit 2 MiB, 4,194,304 pixels and 4096 per edge. The Rust helper generates a single PNG preview up to 1024 pixels per edge without source metadata.                                                                                                                                     |
| [Documents](../../docs/design/chat/desktop-reader.md)       | Read Markdown, MDX as text and Markdown, simplified HTML and image-mode SVG. Switch to source. Follow a compatible relative link with a fresh local read. Up to 256 KiB. No scripts or external assets.                                                                                                                               |
| Tasks                                                       | Start and finish a manual comparison of Git-visible files. Up to three local records per directory. Review saved changes and restore one complete text file at a time. Added and removed paths require File Operations. Changes may include edits by others. Desktop records cannot determine what a model changed.                   |
| Terminal                                                    | Each tab starts a shell, up to eight. The shell runs as the OS user and can leave the directory. It has a reduced environment and skips login scripts. Detached daemons may survive closure.                                                                                                                                          |
| Browser                                                     | Isolated temporary HTTP(S) browsing. Chat login is separate. Opening the system browser requires confirmation. Add up to 50 manual notes per tab. Closing the tab clears them.                                                                                                                                                        |
| [Skills](../../docs/design/chat/desktop-skills.md)          | Two approvals cover listing local project skills and opening one reviewed SKILL.md. View up to 64 KiB as text. The App never executes skills or scans provider accounts.                                                                                                                                                              |
| [Alerts](../../docs/design/chat/desktop-alerts.md)          | Enable the App and separately confirm watching this conversation. Only observed transitions update the local panel and any independently enabled tray. The indicators reveal no message details and do not confirm success.                                                                                                           |

The offline tool view and network chat view are separate. Chat can send session, appearance, running and waiting hints and request panel visibility. It gets no local data. All packaged local Apps share one trusted view. Only bundle reviewed sources. Select a subset with `VIBEONE_APPS=files,changes npm run desktop:bundle`. The names are files, changes, editor, fileops, compare, image, reader, skills, tasks, terminal, browser and alerts. The plain shell has no local tools. Browsers and phones gain no native privileges by connecting to the same Host. [Node settings](../../docs/design/chat/session-roots.md) separately control where agents execute.

On macOS arm64 the workspace bundle is `clients/desktop/dist/workspace/VibeOne-darwin-arm64/VibeOne.app`. Launch with an explicit CHAT_ORIGIN. With the current Web build and debug Rust Host built, run `node verify-tools.mjs --packaged` and `node verify-workbench.mjs --packaged` from this directory. Tests use disposable profiles and simulate the native confirmation dialogs.

## Plain shell and window boundary

The original [desktop main process](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts) informs window behavior. This access point presents the same React workbench served to browsers by an independently running Rust or Go chat Host. Use a native title bar, a 1280 × 840 initial window, a compact sidebar on narrow screens, native keyboard editing and the Host's theme, accessibility and in-memory login. Retain the [approved four-bar icon](../../assets/brand/README.md). Retry a failed initial connection in a native dialog. Closing the window exits the client and leaves accepted work with the Host.

Follow [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security). The launch origin is explicit and immutable. Load only the root page and same-origin resources in an ephemeral [session](https://www.electronjs.org/docs/latest/api/session). Reject credentials, paths, query strings and fragments in the launch setting. Require HTTPS outside loopback. Use a sandboxed, isolated renderer without Node access, preload, IPC bridge or webview. Deny redirects, other navigations, new windows, downloads, permission requests and external URL handlers through [WebContents](https://www.electronjs.org/docs/latest/api/web-contents). No application menu, shell integration, model SDK, background service or Host lifecycle controls. Standard web inputs remain subject to the same user selection as in a browser.

## Run and verify

Use Node.js 22.18 or newer. Run all commands from this directory. Dependencies and the lockfile are independent of the workspace root.

```sh
npm ci
npm run runtime
npm test
CHAT_ORIGIN=http://127.0.0.1:4320 npm start
```

Start and configure the Host separately. For a remote server use its exact HTTPS origin. Enter the personal key only in the workbench. Use a dedicated launch environment without provider credentials. The app has no default server or saved account.

`npm run verify` uses [Playwright Electron](https://playwright.dev/docs/api/class-electron) with an isolated test origin, a separate Chromium page and synthetic text. Select an existing browser with `VIBEONE_BROWSER=chrome` or run `npx playwright install chromium`. Run on a desktop with a working system sandbox. Verify both clients see the same data, the Host remains available after closing Electron, and the renderer cannot open secondary windows or leave the origin.

`npm run package` builds a native bundle in `dist/` for the current OS and architecture using [Electron Packager](https://github.com/electron/packager). Supply `CHAT_ORIGIN` to the packaged executable through a managed launcher. The bundle contains only the desktop shell and artwork. Signing, notarization, enterprise distribution and runtime updates remain release operations.

To repeat the checks against the packaged application, use `npm run verify -- --packaged`. An optional `--host` check requires a running test Host at `CHAT_ORIGIN=http://127.0.0.1:PORT` and a `CHAT_VIEWER_FILE` pointing to a private disposable key file. It refuses non-viewer roles and only signs in, verifies the workbench, closes the desktop and checks browser access. Never use production credentials.

On Apple silicon, start the resulting local package with the following command.

```sh
CHAT_ORIGIN=http://127.0.0.1:4320 ./dist/VibeOne-darwin-arm64/VibeOne.app/Contents/MacOS/VibeOne
```
