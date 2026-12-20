# VibeOne desktop access point

[简体中文](README.zh-CN.md) · [Host decision](../../docs/adr/0004-chat-hosts.md) · [Workbench and prototype](../../docs/design/chat/workbench.md)

## Window and trust boundary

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
