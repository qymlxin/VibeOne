# VibeOne Connect · 0.5.1

These steps apply to the published [0.5.1 image](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1). In the [single-app source build](../README.md), choose a connection inside VibeOne.

[简体中文](README.zh-CN.md)

**Coding or managing requirements on this Mac?** Drag the top-level `VibeOne.app` to Applications and open it. You can skip this folder.

To use an option below, copy the whole `VibeOne Connect` folder to a private location. Double-click one command in your copy. Keep `runtime` beside the commands. They start the programs inside it for you.

| Task                                                    | Open                                    |
| ------------------------------------------------------- | --------------------------------------- |
| Connect to an existing VibeOne service                  | `Connect to Server.command`             |
| Access your local data from the desktop and a browser   | `Start Local Web.command`               |
| Keep desktop preferences, journal and board on this Mac | `Start Local Web and Keep Data.command` |

**Existing service** — Enter just the origin, e.g. `https://vibeone.example.org`. HTTP is allowed only on loopback. Omit paths and secrets. Return cancels an empty prompt. Sign in after the window opens. This command starts no local service and inherits no agent permissions from the main app.

**Local web** — Quit the main app first and use one local command at a time. Open `http://127.0.0.1:4331` in your browser and sign in with the key in `~/VibeOne-personal-v1/owner.key`. Keep the key private. Both options retain local projects and conversations. Back up `~/VibeOne-personal-v1` before upgrades.

- By default desktop preferences, journal and board last for the session. The browser continues working after you quit the app. Press Control+C in Terminal to stop the service.
- Type `KEEP` each time you choose to retain them. Quitting normally stops the service and saves those three items in plaintext at `~/VibeOne-personal-v1/desktop-local-data.json`. Keep secrets out.

These optional commands use an independent client. For AI replies, configure an [execution node](https://github.com/qymlxin/VibeOne/blob/main/deploy/chat/node-kit/README.md) for the target service. Use the top-level app for local AI coding.
