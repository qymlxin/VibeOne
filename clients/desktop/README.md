# VibeOne desktop access point

[简体中文](README.zh-CN.md) · [Host decision](../../docs/adr/0004-chat-hosts.md) · [Workbench and prototype](../../docs/design/chat/workbench.md)

## Personal macOS preview

Run `npm run desktop:prepare` after the normal root install, then `npm run desktop:personal` on macOS with Rust's `wasm32-unknown-unknown` target installed. Verify `clients/desktop/dist/VibeOne-personal-mac.zip.sha256` against the ZIP in that directory. Extract the complete ZIP. Double click **Start.command** in **VibeOne Personal**. The [launcher](../../docs/design/chat/personal-launch.md) starts a dedicated Rust Host and opens the workspace edition. The build is unsigned and has no automatic update path.

Keep the terminal open. Open `~/VibeOne-personal-v1/owner.key` privately and enter the key at login. Keep the data directory outside all shared workspaces. The browser can connect at `http://127.0.0.1:4331`. A port collision stops startup. A different `VO_PERSONAL_PORT` changes the origin and local workspace bindings. Closing the desktop leaves the Host running. Finish tasks and save drafts before pressing Ctrl+C in the launch terminal. Restart with the same command. The package omits model credentials, the execution node and legacy history. To run queued turns, configure an [official SDK node](../../docs/design/chat/execution-node.md) separately. No Node.js installation is needed to launch the extracted client and Host.

## Desktop workspace edition

Run these commands at the repository root. First serve the current chat Web build from a [personal Host](../../docs/design/chat/local-host.md) or [team Host](../../docs/design/chat/server-host.md). Use Unix with Rust, Git and Electron. The local package was exercised on macOS arm64. Use a trusted Host and a launch environment free of model credentials.

```sh
npm run desktop:prepare
CHAT_ORIGIN=http://127.0.0.1:4320 npm run desktop
npm run desktop:test
npm run desktop:bundle
```

After login, press Cmd/Ctrl J or use 本机工具 in the header. In a conversation add trusted roots with the native picker, then enable plugins per project. Directory selection is remembered separately per conversation. Collapsing keeps tabs alive. Save pending edits before closing the app, disabling a plugin, switching roots or changing conversations. Those actions release the affected tools.

| Tool | Permission and limits |
| --- | --- |
| Files | Browse one directory at a time, search names or text and preview up to 256 KiB. [Artifacts](../../docs/design/chat/artifacts.md) are private local plaintext. Use a trusted individual OS account. |
| Changes | Inspect branch, staged and working patches and recent commits in a standalone Git checkout. Hidden files, generated directories and suspected secret names are filtered. |
| [Editor](../../docs/design/chat/edit.md) | Enable separately. Enter a relative path or open a search result. Confirm each replacement of existing text in a native dialog. Keep a copy of your draft on conflict. |
| Terminal | Each tab starts a shell, up to eight. The shell runs as the OS user and can leave the directory. It has a reduced environment and skips login scripts. Detached daemons may survive closure. |
| Browser | Isolated temporary HTTP(S) browsing. Chat login is separate. Opening the system browser requires confirmation. |

The offline tool view and network chat view are separate. Chat can send session and appearance hints and request panel visibility. It gets no local data. All packaged local Apps share one trusted view. Only bundle reviewed sources. Select a subset with `VIBEONE_APPS=files,changes npm run desktop:bundle`. The names are files, changes, editor, terminal and browser. The plain shell has no local tools. Browsers and phones gain no native privileges by connecting to the same Host. [Node settings](../../docs/design/chat/session-roots.md) separately control where agents execute.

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
