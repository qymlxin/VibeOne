# Personal desktop · launch and local agents

[简体中文](personal-quickstart.zh-CN.md) · [Current screens](../../guides/personal-desktop.md) · [0.5.1 prototype](personal-quickstart.html) · [Host decision](../../adr/0004-chat-hosts.md) · [Operator node](execution-node.md)

## Design decision

The [single desktop entry](one-desktop.md) offers a local and a remote Host. The following rules apply to local mode without browser access. The independent browser, workspace and CLI from ADR 0004 remain supported.

On a Mac running Mira 0.0.936 we saw a default-program setting and an opt-in for local login per tool. The installed package has recognizable public App Server and stream-json protocol names. These are clues about the integration, without proving which path a session actually uses. Follow the user experience. Do not add either transport, ACP, command wrappers, reverse-engineered authentication or a shared account service. Review the published SDKs and terms before releasing.

[Mira](https://mira.pro/docs/quickstart) · [Codex SDK](https://developers.openai.com/codex/sdk/) · [Codex exec](https://developers.openai.com/codex/noninteractive/) · [Codex settings](https://developers.openai.com/codex/config-basic/) · [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) · [Anthropic](https://code.claude.com/docs/en/legal-and-compliance) · [Electron](https://www.electronjs.org/docs/latest/api/utility-process)

## First use

- After the user chooses local, launch Rust and open the existing project. Keep the four-bar mark, two rows, a directory choice and one primary action in the trusted offline panel. Test dark and light themes, 320 px, long paths, keyboard order, focus, pending, missing, error, rescan and Escape.
- Offer Codex when detected. The [Codex SDK](https://developers.openai.com/codex/sdk/) uses `codexPathOverride` with the reviewed real path. Only the installed program can consult default authentication and personal configuration. Do not import credentials, endpoints or force an account. The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript) receives `pathToClaudeCodeExecutable`, an isolated home and a per-activation developer key. Never pass a subscription login.
- Show the project, directory and cost warning. Default to an empty private workspace. A native picker permits choosing a trusted checkout instead. A grant applies to **new** work in that project. The user can skip, return to setup or stop. Opening, discovery, activation and switching must not send input to a provider. Never silently substitute an engine or retry a paid request.

## Workspace states

[Workspace prototype](personal-workspace.html) · [Connecting](personal-workspace.html?loading) · [Retry](personal-workspace.html?error)

Keep the existing login layout, four-bar mark and theme tokens. In the native local chat show progress, retry or reload, never a key field. In a project show a local agents action on the start screen and in Settings. Hide pairing, node key hints and server setup. Keep the composer available for drafting. The footer offers a keyboard-accessible local agents action while connected or offline. Distinguish a node heartbeat from a verified provider login. A user can open Settings and stop an active grant before enabling a different project. Viewing another project does not automatically move a grant.

Only enable sending when all selected engines and requested inputs are currently available. In desktop mode only, after receipt lookup the Host rejects a new submission with HTTP 412 if that condition or the grant has changed. Preserve the draft, refresh live state and offer a manual retry. Show queue recovery guidance for previous turns and explicit provider login guidance on SDK failure. Quitting closes the supervised app. Other clients retain manual sign-in, pairing and offline queuing.

## Returning to chat

[First Claude member](personal-member.html) · [Conflict](personal-member.html?error)

The personal worker reports readiness only after a successful first local Host poll. Closing setup, or losing the worker, tells chat to refresh the active project using an empty event. This event carries no status, paths, grants or account details. Preserve the periodic refresh and Host checks. Never start a conversation, change an existing recipient or send a draft on refresh.

If Claude is the only available engine, prefer a Claude member on a new conversation. With none in the project, open the regular member form with the Claude engine selected. Explain why, keep role presets and duplicate checks, and offer existing members as an alternative. On confirmation, reuse the newly created member in the normal conversation review. Explicit member choices, cloning and editing keep their existing engine. Use the same sheet, focus order, scroll behavior and themes. Keep browser, manual and server defaults unchanged.

## Finding installed commands

Check `codex` and `claude` without running them. Use `~/.local/bin`, `~/.node/node_global/bin`, `~/.npm-global/bin`, `~/.bun/bin`, `~/bin`, `~/Library/pnpm`, `~/.local/share/pnpm`, `~/.local/share/fnm/aliases/default/bin`, `~/.yarn/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`. PATH can rank this list. When needed, inspect at most 64 names directly under `~/.nvm/versions/node` for canonical `vX.Y.Z/bin` locations. Ignore project-dependent shims under Volta, asdf and mise. Do not read shell profiles, CLI configuration or login files.

Check ownership, permissions and executable identity at detection, admission, worker startup and use. Record the link and real target. Reject project paths or unexpected replacements. For npm JavaScript entry points, prefer a sibling `node` and otherwise check recognized installation locations. Verification cannot establish provenance, compatibility, login or quota. Users must install trusted software and check the displayed paths.

## Installing and refreshing

A missing command offers a fixed link to [Codex CLI](https://developers.openai.com/codex/cli/) or [Claude Code](https://code.claude.com/docs/en/setup). No dynamic destination, installer, global package change or automatic download. Rescan clears write intent and key input. Reveal the Claude key field only for an installed program. Clear it on close, stop, rescan, collapse or attempted activation. Leave previously installed components in place and keep them outside the worker search path.

## Preview integrity

Apple Silicon builds use ad hoc signatures for the assembled VibeOne app and its Electron helper bundles. Verify nested frameworks first and only seal bundles that require it. Never re-sign anything under the SDK resources. Verify the complete app after extraction, compare the packaged SDK files with the build inventory and publish SHA-256 checksums. Ad hoc signatures identify no verified developer. The preview does not have Apple notarization. Follow [Apple's distribution guidance](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac) and the device's security policy.

## Trust and lifecycle

1. Keep the local session independent from server settings. Only an authenticated self-launched child bound to the designated loopback port can issue the in-memory VibeOne desktop grant over private pipes. Do not pass a persistent owner or node key to Electron. Restrict the grant to the current chat main frame, its exact origin and allowed owner requests. The page receives a placeholder and the ability to open settings. Block raw credentials, activation requests, file paths, device enrollment and node traffic from the page. Verify the trusted bundled panel separately. Neither a web client nor a plugin can enable the executor.
2. The dedicated Rust desktop mode serves the interactive owner and one approved worker grant only. Bind the temporary worker to the project, generation, supported engines and fixed instance. Check active projects. Mark new turns inside their creation transaction. Ordinary clients, earlier queued work, receipt replays and previous activations do not receive this grant. Preserve queue order, cancellation, single active lease, project and context checks. Disable stops new claims, invalidates the grant and interrupts execution. An old head may need manual cancellation before newer work can run.
3. The worker lives outside the renderers. Use the existing official adapters, lease and cancellation code. Pass only a validated launch envelope through the private parent channel. Keep the Codex home decision separate from the temporary image directory, execution state and Claude home. Pin the workspace identity for each session. Changing a bound directory needs a new conversation. Default to read-only. Never inherit provider keys, proxy settings, arbitrary server flags or SDK path overrides from the parent.
4. No grant or model key is persisted. On launch failure, component failure, logout, port collision, unexpected Host exit or shutdown, fail closed. Keep history in the existing private Host directory. Maintain the existing optional text retention rules for the advanced launcher.

## Acceptance

First exercise a synthetic prototype. Before publishing, build the actual personal app and verify on a fresh disposable account directory with no model login, no user key and no external request. Cover installed/missing CLI markers, links, forged origin and existing server configuration, startup races, stale grants, repeat receipts, wrong project and directory, empty and failed SDK paths, cancellation and restart. Use only SDK doubles for inference. Verify official dependency identity and packaging, default workspace exclusion, matching main commit, package digests and all PR and main jobs. Publish the new release from the verified main revision with platform, signing and live-account limitations.
