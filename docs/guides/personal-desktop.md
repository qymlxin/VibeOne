# First conversation on a Mac

[简体中文](personal-desktop.zh-CN.md) · [Download 0.5.1](downloads.md) · [Build and verify](chat-build.md) · [Connection design](../design/chat/one-desktop.md)

**Which app did you open?** The [published 0.5.1 guide](https://github.com/qymlxin/VibeOne/blob/v0.5.1/docs/guides/personal-desktop.md) covers the release with a separate VibeOne Connect folder. The steps below cover **current source builds**. The desktop version number still reads 0.5.1. A source build opens a choice of connections first.

## Open a workspace

On an Apple Silicon Mac, quit the previous app and back up `~/VibeOne-personal-v1` before trying a build. Verify the checksum from the same build. Drag **VibeOne.app** to Applications and open it. This preview uses an ad hoc signature and has no Developer ID, Apple notarization or automatic updater. Follow [Apple's security guidance](https://support.apple.com/en-us/102445) and your device policy.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-entry-dark.png">
  <img width="512" src="../images/personal-entry.png" alt="Choose to work on this Mac or enter an existing service address">
</picture>

- **本机运行 → 在本机打开** starts the private Rust Host and opens your local projects. No VibeOne key, separate server or developer tools are required to browse. You can skip agent setup.
- **连接远程** takes a trusted HTTPS origin such as `https://vibeone.example.com`. Only loopback addresses can use HTTP. Omit paths, passwords, query strings and fragments. Sign in after the page opens. The app leaves the [remote service](../../deploy/chat/README.md) and [its nodes](../../deploy/chat/node-kit/README.md) under their own management.
- To use a browser on this Mac, select **使用本机网页模式**. Open **Connection → Open in Browser** and sign in at `http://127.0.0.1:4331` with the VibeOne access key from `~/VibeOne-personal-v1/owner.key`. Keep the key private. The desktop agent is unavailable in this mode. The local Host stops when you quit or switch. See [local storage](../design/chat/personal-retain.md) before choosing `KEEP`.

Save drafts before choosing **Connection → Switch Connection…** (⇧⌘K). Cancel returns to the same window. Confirming closes terminals, stops the current local worker and revokes its grant. The new connection gets a fresh session. Changes already written to a project remain.

## Set up installed agents

Choose **安装指南** for [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/setup) to open the vendor's instructions. Complete installation yourself, choose **重新检测** and expand **本机路径与登录说明** to check the paths. VibeOne includes the official JavaScript SDKs. It never downloads agent executables or npm. An npm installation of a CLI needs its own compatible Node.js.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../images/personal-setup-dark.png">
  <img width="568" src="../images/personal-setup.png" alt="Local agents window with synthetic detection results, Codex, Claude Code setup, workspace and activation">
</picture>

## Start a conversation

1. Check the project name in Local agents (本机智能体). The default private empty folder works for planning. To read code, choose 选取目录 and select a separate working copy you have reviewed.
2. **Codex** is checked by default when detected. To sign in, use the official CLI, for example `codex login`. Review your personal configuration and any tools you have enabled there. The [Codex SDK](https://developers.openai.com/codex/sdk/) uses the installed program, which handles available local authentication. Choose 启用并进入.
3. Choose 新建对话, review the members and engines and confirm. The default steward uses Codex. Check the contents and directory before sending. **Sending submits input to the provider and can incur charges.** Activation only connects the local process. It does not test the account, quota or model. Choose 稍后设置 or press Escape to manage members, read history or draft without enabling execution.
4. Open 本机智能体 in the composer or Settings to check availability again, inspect the active selection or stop it. Stopping interrupts current work. One project can be active at a time. Stop before enabling another project. Start a new conversation after changing directories. Quitting the app (⌘Q) stops this Host and worker. Confirm again on the next launch.

## Use the requirements workspace

Even after choosing 稍后设置, open [需求空间](requirements.md) on the left to capture, split, review and archive requirements. Saved records stay with the Host. Enable the independent delivery tools when needed for tickets, approvals and operations.

## Allow code changes for this activation

Each activation starts read-only. The older 0.4.0 build has no write mode.

1. Commit or back up your work and check that the checkout contains no credentials or links. Open 本机智能体, select engines and choose a trusted Git directory. The dedicated empty directory stays read-only.
2. Select 本次允许修改代码, then 核对写入权限. Check the project, folder and engines in the system dialog. Cancel or Escape leaves execution off. Confirming 允许本次修改 puts AI 可写 and the project ID in the main window title.
3. Start a new conversation and describe the goal. Starter prompts only fill the draft. Review recipients before sending. The grant applies only to new messages sent to the selected engines in this project during this activation. Start a new conversation after changing access or folders. The previous context cannot cross that boundary.
4. **Codex** can add, modify and delete files without asking for each one. Confirm each **Claude Code** Edit or Write separately in 待处理. Check the relative path and byte counts. There is no full patch in this prompt. To review content first, stay read-only and use the editor's 预览差异 before manually saving.
5. Stop with 停用智能体 or quit to revoke access. Changes already made remain on disk. Check staged and unstaged changes in the authorized Git tool and run project tests in the terminal. The next activation starts read-only.

Review the [design and limits](../design/chat/personal-write.md). Desktop tools and agents have separate folder selections. Point them at the same checkout when reviewing changes.

## Use Claude Code

When Claude Code is detected, choose 设置 and enter your own Claude Console developer API key. The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) uses the installed executable and a private profile for this activation. Stopping the agent leaves its local installation alone. Existing optional components installed by 0.5.1 are neither loaded nor deleted.

[Anthropic's rules for third-party apps](https://code.claude.com/docs/en/legal-and-compliance) require approved developer authentication. The personal app does not reuse Claude subscription logins or accept OAuth tokens. Keep keys out of messages, screenshots, shell commands and project files. The chat page and Host never receive the key entered in settings.

For Claude alone, uncheck Codex before enabling. On first use, choose 新建对话, pick a role preset and choose 创建并选择成员 to review the conversation. A Claude member takes precedence when one already exists. If both engines are enabled, select Claude Code in 创建成员, then include that member in your conversation. Changing settings leaves the recipients of existing conversations intact.

## Detection, data and recovery

- **已检测到** means an executable was found. Check the path and install only from a trusted source. Discovery does not verify the publisher, version, sign-in or quota. It reads file metadata without running tools, sourcing shell scripts or reading provider login files. Common user, Homebrew and npm locations and up to 64 NVM entries are checked. PATH can prioritize recognized locations. Arbitrary custom directories and project-dependent shims can be missed. If a command changes after detection, rescan. See the [directory rules](../design/chat/personal-quickstart.md).
- **Directory unavailable** — use 恢复空白. Codex requires a real `.git` directory. Use a clean copy with no credentials, environment files or links. Avoid trees containing `.env*`, `.codex`, `.claude` or links under `node_modules/.bin`. Agent execution is separate from permissions for desktop Git and terminal tools. Directory checks alone cannot provide system isolation.
- **Launch failed** — verify the archive and check local port `127.0.0.1:4331`. Quit another VibeOne app or local web service before retrying. Keep `~/VibeOne-personal-v1` private. Quit and back it up before upgrading. The main app and local web mode share the projects and history there. UI drafts are temporary. Official tools and the local execution directory can also retain their own session data.
- **Send unavailable or execution failed** — check the project, recipient engines, network, official login or developer key, and quota. Only messages sent after activation qualify. Review and cancel older queued messages that block the head of the queue or start a fresh conversation. Retry manually. Review all pending work before starting a manual node.

## Other access points

The desktop ignores inherited `CHAT_*` settings, provider keys and executable overrides. Only 本机运行 without browser access can activate the local desktop worker. Its grants stay on this Mac. For Linux, upgrades or the published 0.5.1 connection tools, see [downloads](downloads.md).

Automated checks cover the image, signature, installed command selection, switching, permission revocation and both SDK imports. They use synthetic program files and no provider accounts. Verify live inference and quota separately in an authorized environment.
