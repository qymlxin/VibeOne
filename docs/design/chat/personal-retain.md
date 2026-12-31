# Keep selected desktop data between personal sessions

[简体中文](personal-retain.zh-CN.md) · [Interactive study](personal-retain.html) · [Personal launcher](personal-launch.md) · [Local Apps](personal-apps.md)

## Choice before startup

In the [main Mac app](one-desktop.md) choose local web access. Desktop storage is temporary by default. Temporary mode never reads, replaces or clears a retained file. The Rust Host owns project history. Tool preferences have their own lifecycle. On a private Mac, choose the retention option and type **KEEP** each time to accept plaintext storage. Cancelling the picker never opens the file. In the published 0.5.1 Connect folder, the equivalent commands are **Start Local Web.command** and **Start Local Web and Keep Data.command**.

A normal switch or quit in retained mode saves the latest committed settings and App records, then stops this launch's Host. Hiding in the tray does not quit. When using a legacy script, finish work and quit the app normally before closing Terminal. Changes made since the last normal quit can be lost in a crash or force quit. Unsaved edits remain temporary. Sign in and approve Apps again at each startup. Disabling an App keeps its records. Explicitly clearing a disabled App's data and quitting normally clears its copy in the next snapshot. Temporary mode makes no such changes.

## Keep the browser temporary

The [original desktop](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts#L187) managed a local child process. A local web session also owns its child. Only an explicit KEEP enables saving. [Electron sessions](https://www.electronjs.org/docs/latest/api/session) can retain cookies, caches, service workers and other origin data. Cleanup on quit cannot protect against forced termination. Always use a fresh, cache-disabled in-memory session for chat. Do not copy or modify Chromium profile files. No persistent partition or transfer of login data. The separate local panel and external previews retain their existing isolation.

The main app requires the offline confirmation. Only the legacy packaged tools build on macOS accepts an explicit `--keep-personal-data` switch only with the canonical personal directory and `http://127.0.0.1:4331`. No alternate port or network Host. Reject an unsafe directory, missing runtime or symlink substitution. Start the sibling Rust binary with a minimal environment, the bundled Web root and `serve DIR --until-stdin-closes`. This optional private mode watches an empty pipe on the existing Tokio event loop. EOF or unwanted input initiates normal shutdown. No data or credentials travel through the pipe. The main app uses this pipe in both web modes. Require this child's own readiness line after bind and a successful same-origin health check. A second launch cannot acquire the same listener. Abort on child failure and never reconnect the retained session to a replacement service.

A separate, invisible, [sandboxed WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view) opens only the bundled Host's script-free JSON health page in that memory session. Block additional requests from this view. Run a packaged isolated preload with no page API. Limit restore and capture to one exchange each over the [helper's own IPC](https://www.electronjs.org/docs/latest/api/web-contents#contentsipc), verifying the active main frame and URL. No injected script, native file capability or new IPC in the chat renderer. No credentials, plugins or network requests in the helper. Restore before loading chat. Capture only on a clean [will-quit](https://www.electronjs.org/docs/latest/api/app#event-will-quit) after successful startup. Suppress capture on lost Host, renderer crash, timeout, malformed storage or unsuccessful startup.

## Plaintext scope

The only desktop data file for this feature is `~/VibeOne-personal-v1/desktop-local-data.json`. Keep the directory owner-only at 0700 and the file owner-only at 0600. No symlinks, hard links, device files or user-chosen destinations. Treat the home, Host and package as trusted local installations. This is not a security boundary against other software running as the same OS account.

- Store the six preset accent colors, theme, open or closed side panels, trajectory display, bounded panel widths and supported avatar styles. Ignore unknown preferences, recent activity, free-form labels, drafts and plugin trust.
- From `vibeone-app-data` version 1, export only `records` for local owner projects `VO` or `P` followed by 32 lowercase hexadecimal digits and the two approved `storage.local` Apps **随手记** and **事项看板**. Validate schema, sizes and revisions. Preserve text as entered, including notes, tables and snippets. Do not enter secrets. Omit account names, unsupported scopes, other stores and unknown Apps.
- No cookie, session storage, cache, site permission, Host key, provider credential, message, automatic upload or model request. Anyone who can read the file can read the selected records. The normal personal Web client keeps its own browser storage.

Use a bounded, versioned file tied to the private Host installation. Validate the complete snapshot before restoration. Reject changes to the source file or installation during a session. Save via an exclusive temporary file, flush and atomic rename while the owned Host still holds the port. Never repair a damaged snapshot silently. Leave the existing file intact and report a generic failure. To start over, quit the app, move that file to a safe location and start the opt-in launcher again. No project or backup deletion.

## Checks

Use only disposable directories, synthetic records and a local packaged Host. Check explicit consent, cancellation, compact light and dark layouts, default and retained launches, project separation, restart, disabled and cleared Apps, old snapshots, corrupt files, symlinks, concurrent changes, busy listener, closed pipe and renderer failure. Inspect the resulting JSON and confirm that login, trust, cookies, unknown preferences and cache entries never reappear. Confirm the unmodified temporary launcher and the generic desktop still work.

### Local web startup check

Verify the first complete stderr line from the exact child before opening a temporary window. Compare its bytes with the Rust Host's fixed loopback readiness line, including the newline. Never interpret a stream chunk as a line or log the received data. Fail on an unexpected byte, wrong address, missing terminator, closed stream, process exit or deadline. Detach listeners and drain later output. Do not retry the launch or probe another process. This verification helper is excluded from both applications.

A disposable run of 100 extracted Host starts produced 16 split messages. The old first-chunk assertion would have rejected 11 valid launches. The bounded comparison accepted every valid line in the fixture, including all 46 split positions and byte-by-byte delivery. Keep a regression for incomplete and unrelated output.
