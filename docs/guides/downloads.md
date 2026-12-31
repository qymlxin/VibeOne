# Download VibeOne 0.5.1

[简体中文](downloads.zh-CN.md) · [Release notes](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) · [Previous release 0.5.0](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.0)

> This page describes the public 0.5.1 files. If VibeOne opens a connection selector, use the [current source guide](personal-desktop.md). You already have all three entry points in the app.

## Code, chat and manage requirements on Mac

**[Download for Mac · Apple Silicon](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg)**

One DMG covers all Mac uses. Download [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) from the same release and run the command below in the download directory. After `OK`, open the image, drag the top-level **VibeOne.app** to Applications and launch it there. Quit the previous app and back up `~/VibeOne-personal-v1` before upgrading. The app has an ad hoc signature and lacks Apple notarization. Follow your device policy and the [first-use guide](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.md).

```sh
grep -E '^[0-9a-f]{64}  VibeOne-macOS-arm64\.dmg$' SHA256SUMS | shasum -a 256 -c -
```

The app includes the Rust service, requirements workspace, editor, terminal, Git and official Codex SDK. Agents need explicit consent to edit code and start read-only. Claude Code requires its optional official SDK and your developer key.

For local browser access or an existing service, copy the whole **VibeOne Connect** folder from the image. Leave `runtime` inside it. Open one command from your copy. You can skip this folder for everyday coding.

| Task                                                                                        | File to open                            |
| ------------------------------------------------------------------------------------------- | --------------------------------------- |
| Enter the HTTPS address of an existing service and sign in                                  | `Connect to Server.command`             |
| Use the desktop and a local browser with persistent projects and conversations              | `Start Local Web.command`               |
| Also save desktop preferences, journal and board in plaintext after typing `KEEP` each time | `Start Local Web and Keep Data.command` |

Connecting to a service starts no local service. Quit before switching between local web mode and the main app. They share projects and a port. The three commands use an independent client. For AI replies, configure an execution node for the target service. See [connection tools](../../clients/desktop/distribution/README.md).

## Run or deploy on Linux x64

Download the [Linux archive](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-Linux-x64.tar.gz) and [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) into an empty directory. Check the archive and extract it after `OK`.

```sh
grep -E '^[0-9a-f]{64}  VibeOne-Linux-x64\.tar\.gz$' SHA256SUMS | sha256sum -c -
tar -xzf VibeOne-Linux-x64.tar.gz
cd VibeOne-Linux-x64
```

Choose `local/` for Rust and SQLite on one machine or `server/` for the Go service and PostgreSQL serving multiple clients. Use `tools/` for the CLI and importer, `agent/` for the optional execution node source and `plugins/` for plugins awaiting review. Extraction starts no services. See the [included guide](../../deploy/chat/unix/README.md).

## Add tickets, approvals, deployments and operations

Skip this if you only need requirements. Download the [optional delivery kit](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-delivery-kit.zip) and [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS). Run the following command on Mac. On Linux replace `shasum -a 256` with `sha256sum`. After verification, unzip and open `install.html` for setup or `preview.html` for an offline example. [Requirements and delivery](requirements.md)

```sh
grep -E '^[0-9a-f]{64}  VibeOne-delivery-kit\.zip$' SHA256SUMS | shasum -a 256 -c -
```

## Upgrading from 0.5.0

All older downloads and checksums remain available. Of the previous ZIPs, `personal` contains the full app, `manual` includes both the independent desktop and the local Rust service, and `workspace` connects to an existing service. Each works on its own. The 0.5.1 DMG covers all three uses. Linux combines five archives into one. The delivery kit remains optional. Keep each release with its own checksums.

`SHA256SUMS` verifies download integrity. The two automatic GitHub `Source code` archives are for building from source.
