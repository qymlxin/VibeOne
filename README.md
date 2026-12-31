# VibeOne · Local coding and requirements

[简体中文](README.zh-CN.md) · [Mac quickstart](docs/guides/personal-desktop.md) · [Documentation](docs/README.md) · [Architecture](docs/adr/0006-one-workspace.md) · [Project memory](MEMORY.md)

Start with a requirement. Read the project, investigate a failure, ask an agent to make a change, then check the diff in Git and run tests in a terminal. The Host you choose keeps your conversations and queue. Enable model execution and external tools separately.

![A new personal project with a coding draft, starter prompts and a new conversation button](docs/images/personal-start.png)

## Start on a Mac

**From source** the [Mac app](docs/guides/personal-desktop.md) now offers 本机运行 and 连接远程. Switch at any time with ⇧⌘K. Install Codex or Claude Code through the vendor's guide, then choose 重新检测. The app includes the two official SDKs and uses installed commands. The browser option is under 本机运行.

**Published 0.5.1 for Apple Silicon** includes the Rust Host, desktop client and Codex runtime. Get the [DMG](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg) and [SHA-256 file](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS). [Verify the download](docs/guides/downloads.md) and drag **VibeOne.app** to Applications. See the [0.5.1 guide](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.md) for the separate Connect folder. The app is ad hoc signed and lacks Apple notarization. Quit and back up `~/VibeOne-personal-v1` before upgrading.

[Linux x64 for local use or server deployment](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-Linux-x64.tar.gz) · [Connections, browsers and upgrades](docs/guides/downloads.md)

**[0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1)** includes project drafts, an editor preview before saving, [write consent for one activation](docs/design/chat/personal-write.md) and a [requirements workspace](docs/guides/requirements.md).

1. In 本机智能体, review the project and folder. The official Codex runtime can use its default local sign-in. Claude Code requires your own developer API key. You can skip setup.
2. Agents start read-only. Choose an isolated Git checkout you trust, select 本次允许修改代码 and confirm in the native dialog. Codex may add, change and delete files without asking about each file. Each Claude Edit or Write needs another decision. Commit or back up first. Start a new conversation after changing folders or access.
3. Draft a goal and press Cmd/Ctrl + Enter to review the new conversation. Send explicitly to queue the turn. The provider receives input and relevant context and may charge for use. Stopping or quitting revokes access. Existing edits remain on disk. Desktop files, Git and terminal tools require separate permissions.

## Run locally in a browser

Use Node.js 22.18+, npm 10, rustup and native build tools. Run the following in the repository root. This path works without model SDKs, Go, PostgreSQL or Docker.

```sh
npm ci --workspace=@vibeone/web --include-workspace-root --ignore-scripts
rustup target add wasm32-unknown-unknown
npm start
```

Open [127.0.0.1:4320](http://127.0.0.1:4320/) and privately enter the key from `~/VibeOne-local-v1/owner.key`. Keep it out of conversations and never share it. Stop with Ctrl+C. Projects and history persist across restarts. The personal Mac app uses `~/VibeOne-personal-v1` separately. These stores do not sync automatically.

- `npm run demo` uses a disposable project. After updating web sources, run `npm run build:chat` and [restage your chosen Apps](docs/design/chat/apps.md).
- The browser manages conversations, drafts and queues. Configure an [official SDK node](deploy/chat/node-kit/README.md) separately for model execution. Review old queued turns before starting it. Desktop approvals never apply to that node.

## Extend as needed

| Purpose                | Implementation                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local development      | [Rust and SQLite](docs/design/chat/local-host.md) own projects, queues and receipts. [Electron](clients/desktop/README.md) hosts the [React](docs/design/chat/local-coding.md) interface on Mac. A browser or [Rust CLI](docs/design/chat/cli.md) can also connect. |
| Requirements and tools | [Eight optional chat Apps](docs/design/chat/apps.md) and [twelve desktop tools](clients/desktop/README.md). Export only passages you reviewed. The [CloudEvents connector](docs/design/chat/intake-bridge.md) runs independently.                                   |
| Agents                 | An isolated TypeScript worker uses only the public Codex SDK and Claude Agent SDK. No credential extraction, account sharing, ACP, runtime replacement or direct model requests.                                                                                    |
| More devices           | Deploy [Go and PostgreSQL](deploy/chat/README.md) separately. Connect clients to the same Host or use [temporary read-only pairing](docs/design/chat/devices.md). Native mobile clients remain future work.                                                         |

[Verification scope](docs/guides/chat-status.md) · [Migration checklist](docs/guides/main-parity.md) · [Build and CI](docs/guides/chat-build.md)

The same features are available to every user. Open 需求空间 under a project to record requirements, designs, tasks and reviews, then check the content before drafting a conversation or handing off a ticket. Use the [optional delivery tools](delivery/README.md) for formal approvals, ticketing, deployments, gateways and operations. [Download the kit](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-delivery-kit.zip) · [Checksum](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) · [Walkthrough](docs/guides/requirements.md).
