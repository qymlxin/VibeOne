# Closing the workspace window

[简体中文](desktop-tray.zh-CN.md) · [Interactive prototype](desktop-tray.html) · [Prior desktop checklist](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/acceptance.md) · [Local App boundaries](desktop-review.md)

## Consent and lifetime

Default close exits the desktop. The optional workspace edition exposes a separate **关闭时收起** action under **本机插件 → 本机偏好设置**. This is a native window operation, separate from saving appearance or App settings. Enabling requires a visible local panel and a native confirmation with Cancel selected. State remains in memory for the current account and project. It survives directory and conversation changes. Disabling, signing out, changing projects or quitting clears it. There is no startup registration. The plain shell, Web, mobile and the network renderer gain no new authority. The independent Host keeps running after desktop exit.

The compact row uses the existing palette, 13 px type, muted scope text, a cobalt keyboard focus outline and a single action. Show a busy state while awaiting the native answer. On dismissal retain the previous state. On failure show a retryable warning and leave close-to-quit active. An enabled state offers immediate disable. The workspace can display diagnostics on request even before tray mode is enabled. Use the approved four-bar icon in both themes. No new App permissions, remote configuration, Shell commands or provider features.

## Menu, privacy and recovery

Use Electron's [Tray](https://www.electronjs.org/docs/latest/api/tray), [BaseWindow events](https://www.electronjs.org/docs/latest/api/base-window#event-close) and [application quit sequence](https://www.electronjs.org/docs/latest/api/app#appquit). Only intercept close after the native menu exists. On macOS hide the window and support Dock activation. On Linux request minimization so the task switcher remains a second recovery route where supported. Tray behavior and minimization depend on the desktop environment. Show local window state, open, fold, view diagnostics and quit. Quit closes the desktop and releases tabs, with explicit notice that the separate Host continues. Never stop, probe or restart the Host. If the account changes while hidden, keep a restore route until the user reopens the window. Never reveal a hidden project because of network activity.

Hiding preserves the current login, drafts, local tabs and running terminals. Treat it as an unlocked session. Invalidate unconsumed terminal gestures and pending file confirmations on hide. Closing the app must always remain possible. Tear down menu handlers on disable or exit. Display a native read-only diagnostic summary with product and runtime versions, window state and local counts only. No origin, paths, user identity, credentials, text, arguments, website, logs, export, clipboard or network. A missing value gets a generic placeholder.

[Execution reminders](notify.md) remain an optional Web App. The desktop denies notification permission and keeps a fixed title. No OS alert, permission prompt, wake lock or background service is added. Verify the denial using a synthetic permission callback.

Check narrow and wide widths and both themes before implementation. Exercise keyboard focus, refusal, enable, hidden state, restore, failure recovery, disable and quit in the prototype. Use isolated native doubles for OS menus, lifecycle events and dialogs, real Electron windows for the workspace controls, and a disposable Host for default close. Confirm bundled and minimal clients keep their original privileges.
