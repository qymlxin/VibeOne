# Current conversation indicators

[简体中文](desktop-alerts.zh-CN.md) · [Interactive prototype](desktop-alerts.html) · [Previously observed events](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/notifications.md) · [Tray consent](desktop-tray.md) · [Browser reminders](notify.md)

## Two independent choices

The optional offline desktop App `alerts` starts disabled. Include it only in selected workspace builds. Its one grant, `desktop.alerts`, allows starting, stopping and clearing local indicators. It needs no working directory. Enabling the App in **本机插件** makes its panel available for this account and project. Opening the panel has no side effect. **开启本次提醒** asks for confirmation with Cancel selected. The approval is limited to this connection and the selected conversation. It cannot be saved or restored. The operator may independently enable the existing tray. The default window still exits on close.

No notification request, system notification, audio, clipboard, direct Host or provider request, subscription to a new service, auto-response, wake lock, title change or outward delivery. The existing Web App remains separate. The chat renderer, previews and all plugins retain their current browser permission limits. The main process checks [IPC sender and frame](https://www.electronjs.org/docs/latest/tutorial/security) on both sides of the [narrow bridge](https://www.electronjs.org/docs/latest/api/context-bridge). It accepts no alert text or arbitrary actions. The two new optional boolean fields on the existing one-way context are used only for the approved local feature. Do not put them into the general tool hint, logs or stored preferences.

## Observe only what is known

- `running` comes from the current, live, unarchived conversation in a valid workspace snapshot. A change from true to false means execution stopped. It does not imply success. Never infer an outcome from a timestamp, missing conversation or queue length.
- `waiting` represents the signed-in user's still-valid inbox requests for this same conversation. Only a known false followed by true produces a pending marker. Unknown inbox state discards its baseline. A request that disappears also clears the pending marker. Distinct requests during a continuous true state cannot be counted.
- Start from the latest valid sample when approved. Never replay existing events. Repeated samples are silent. Clearing a marker leaves the baseline, conversation and actual requests unchanged. A later transition may set it again. Keep the end marker until cleared or stopped.
- Stop and forget markers on loss of valid conversation state, switching conversation, project or account, signing out, navigation, disabling the App or quitting. A late or overlapping confirmation cannot restart it. While hidden, only already arriving observations can update the indicator. Background throttling and gaps can miss changes. No background guarantees or additional polling.

## Feedback and checks

Show the existing focus ring, a small accessible badge on the tools bar, and separate text rows for **有待办** and **执行已结束**. Opening the badge does not acknowledge anything. Use only fixed text in an already authorized tray menu. Keep the original icon and access to Open and Quit. Follow the [Electron example](https://github.com/electron/electron/blob/main/docs/tutorial/tray.md) and republish the [menu on changes](https://www.electronjs.org/docs/latest/api/tray). Never embed names, paths, identifiers, credentials or conversation contents in reminders.

In Chrome, exercise simulated approvals, cancellation, initial and repeated observations, unknown states, acknowledgements, disconnect, conversation switch and independent tray state in light and dark themes at 320, 540 and 920 px. Use a synthetic main-process state and tray double for unit tests. Validate the controls with an isolated Electron profile and synthetic chat page, then check the production React client against a disposable Host. Keep the minimal and plain packages free of the optional native module.
