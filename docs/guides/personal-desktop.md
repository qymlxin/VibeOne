# First conversation on a Mac

[简体中文](personal-desktop.zh-CN.md) · [Download 0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) · [Build and verify](chat-build.md) · [Design and prototype](../design/chat/personal-quickstart.md)

For one person on an Apple Silicon Mac, download [VibeOne-macOS-arm64.dmg](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/VibeOne-macOS-arm64.dmg) and [SHA256SUMS](https://github.com/qymlxin/VibeOne/releases/download/v0.5.1/SHA256SUMS) into the same folder. The archive includes the desktop, the Rust Host that keeps projects and conversations on this Mac, the web interface, the Codex SDK and its official runtime. No server deployment, Node.js installation, execution node configuration or VibeOne key entry is required.

Check the files in the download folder. After `OK`, open the DMG, drag the top-level **VibeOne.app** to Applications and launch it there. Skip `VibeOne Connect` for everyday coding. This preview uses an ad hoc signature. It has no Developer ID, Apple notarization or automatic updater. A checksum checks the download only. macOS or your organization may block launch. Follow [Apple's security guidance](https://support.apple.com/en-us/102445) and your device policy.

```sh
grep -E '^[0-9a-f]{64}  VibeOne-macOS-arm64\.dmg$' SHA256SUMS | shasum -a 256 -c -
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-setup-dark.png">
  <img width="568" src="../images/personal-setup.png" alt="Local agents window with synthetic detection results, Codex, Claude Code setup, workspace and activation">
</picture>

## Start a conversation

1. Check the project name in Local agents (本机智能体). The default private empty folder works for planning. To read code, choose 选取目录 and select a separate working copy you have reviewed.
2. **Codex** is checked by default. If you already use a normal local Codex login in its default profile, choose 启用并进入. To sign in, use official Codex, for example by running `codex login` yourself. VibeOne calls the [Codex SDK](https://developers.openai.com/codex/sdk/). Its [official runtime](https://developers.openai.com/codex/noninteractive/) handles available local authentication. Review existing personal settings and any tools configured there first.
3. Choose 新建对话, review the members and engines and confirm. The default steward uses Codex. Check the contents and directory before sending. **Sending submits input to the provider and can incur charges.** Activation only connects the local process. It does not test the account, quota or model. Choose 稍后设置 or press Escape to manage members, read history or draft without enabling execution.
4. Open 本机智能体 in the composer or Settings to check availability again, inspect the active selection or stop it. Stopping interrupts current work. One project can be active at a time. Stop before enabling another project. Start a new conversation after changing directories. Quitting the app (⌘Q) stops this Host and worker. Confirm again on the next launch.

## Use the requirements workspace

Even after choosing 稍后设置, open [需求空间](requirements.md) on the left to capture, split, review and archive requirements. Saved records stay with the Host. Enable the independent delivery tools when needed for tickets, approvals and operations.

## Allow code changes for this activation

0.5.1 starts read-only. Quit and back up `~/VibeOne-personal-v1` before upgrading. Agents in the older 0.4.0 app cannot write.

1. Commit or back up your work and check that the checkout contains no credentials or links. Open 本机智能体, select engines and choose a trusted Git directory. The dedicated empty directory stays read-only.
2. Select 本次允许修改代码, then 核对写入权限. Check the project, folder and engines in the system dialog. Cancel or Escape leaves execution off. Confirming 允许本次修改 puts AI 可写 and the project ID in the main window title.
3. Start a new conversation and describe the goal. Starter prompts only fill the draft. Review recipients before sending. The grant applies only to new messages sent to the selected engines in this project during this activation. Start a new conversation after changing access or folders. The previous context cannot cross that boundary.
4. **Codex** can add, modify and delete files without asking for each one. Confirm each **Claude Code** Edit or Write separately in 待处理. Check the relative path and byte counts. There is no full patch in this prompt. To review content first, stay read-only and use the editor's 预览差异 before manually saving.
5. Stop with 停用智能体 or quit to revoke access. Changes already made remain on disk. Check staged and unstaged changes in the authorized Git tool and run project tests in the terminal. The next activation starts read-only.

Review the [design and limits](../design/chat/personal-write.md). Desktop tools and agents have separate folder selections. Point them at the same checkout when reviewing changes.

## Use Claude Code

Select 设置 and then 联网安装组件 to install the pinned official [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview) and dependencies from the public npm registry after confirmation. Allow 1.5 GB free. You can cancel during installation. Enter your own Claude Console developer API key after installation. It is used for this activation only. After stopping, choose 移除组件 and confirm to remove the component. Your official installations and conversation history remain.

[Anthropic's rules for third-party apps](https://code.claude.com/docs/en/legal-and-compliance) require approved developer authentication. The personal app does not reuse Claude subscription logins or accept OAuth tokens. Keep keys out of messages, screenshots, shell commands and project files. The chat page and Host never receive the key entered in settings.

For Claude alone, uncheck Codex before enabling. On first use, choose 新建对话, pick a role preset and choose 创建并选择成员 to review the conversation. A Claude member takes precedence when one already exists. If both engines are enabled, select Claude Code in 创建成员, then include that member in your conversation. Changing settings leaves the recipients of existing conversations intact.

## Detection, data and recovery

- **已检测到** means an executable was found. VibeOne checks for `codex` and `claude` in common installation directories, the command search path and a bounded list of NVM version directories. It does not run discovered programs, read provider login files or probe accounts. Custom installations can be missed. The official SDKs still use their own runtimes.
- **Directory unavailable** — use 恢复空白. Codex requires a real `.git` directory. Use a clean copy with no credentials, environment files or links. Avoid trees containing `.env*`, `.codex`, `.claude` or links under `node_modules/.bin`. Agent execution is separate from permissions for desktop Git and terminal tools. Directory checks alone cannot provide system isolation.
- **Launch failed** — verify the archive and check local port `127.0.0.1:4331`. Quit another VibeOne app or local web service before retrying. Keep `~/VibeOne-personal-v1` private. Quit and back it up before upgrading. The main app and local web mode share the projects and history there. UI drafts are temporary. Official tools and the local execution directory can also retain their own session data.
- **Send unavailable or execution failed** — check the project, recipient engines, network, official login or developer key, and quota. Only messages sent after activation qualify. Review and cancel older queued messages that block the head of the queue or start a fresh conversation. Retry manually. Review all pending work before starting a manual node.

## Other access points

The personal app ignores `CHAT_*`, inherited provider keys and executable overrides. It does not accept browser logins, paired devices or external workers. Its grants stay on this Mac.

Copy the entire [VibeOne Connect](../../clients/desktop/distribution/README.md) folder from the image to your own directory. Keep `runtime` inside it and choose an action from your copy.

- For a browser, quit the main app first. Open `Start Local Web.command`. Choose `Start Local Web and Keep Data.command` to retain desktop preferences, journal and board too. See [local web access](../design/chat/personal-launch.md).
- For an existing service, open `Connect to Server.command` and enter its HTTPS origin. This launches just the client. Sign in after the page opens. The [Go service](../../deploy/chat/README.md) uses [independent node settings](../../deploy/chat/node-kit/README.md) and inherits no local grants.
- For upgrades and Linux, see [choose a download](downloads.md).

Automated checks cover the read-only disk image, app signatures, isolated launch, component installation and removal, node registration and SDK doubles. Verify real accounts, quota and paid inference only in an authorized environment.
