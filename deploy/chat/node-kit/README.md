# VibeOne · Optional chat execution node

[简体中文](README.zh-CN.md)

This archive contains the original TypeScript chat worker and a standalone npm lock. A Rust personal Host or Go server Host keeps the queue and permissions. Without a worker, new turns stay queued. Installing this archive never starts the worker. It contains no provider runtime, third-party binaries, credentials or session data.

## Install in isolation

1. Check the archive’s SHA-256 against the trusted release checksum before extraction. Use a new empty directory outside any checkout, npm workspace and private state. Use a separate unprivileged account or container for each project. Keep unrelated credentials, system sockets and databases out of reach.
2. Use [Node.js 22.18 or later](https://nodejs.org/docs/latest-v22.x/api/typescript.html) with npm on a platform supported by both packages. With no runtime credentials in the installation environment, run the following command inside the extracted directory.

```sh
npm ci --no-audit --no-fund
```

[npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/) needs registry access on a cold cache. Keep optional platform packages enabled. This installs the locked [Codex SDK](https://developers.openai.com/codex/sdk/), [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart), Zod and their dependencies. If the lock, platform or verification fails, stop. Never substitute a runtime, change the lock, extract a signed-in user’s credentials or switch to another transport.

## Configure one project

Inject the following environment variables through the service manager only at runtime. Keep secrets out of arguments, logs, messages and files in the working tree. Use dedicated, authorized API keys. Do not use browser cookies, subscription tokens, OAuth caches or shared logins.

| Variable                              | Value                                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `CHAT_ORIGIN`, `CHAT_PROJECT`         | Exact Host origin without a trailing slash, using HTTPS or loopback HTTP, and the project ID.                              |
| `CHAT_INSTANCE`, `CHAT_NODE`          | Stable node name and the project’s separate node credential. Never use a user access key.                                  |
| `CHAT_WORKSPACE`                      | Absolute reviewed checkout. Exclude secrets, links and local provider settings. Use a Git checkout for Codex.              |
| `CHAT_STATE`                          | Private absolute directory outside the checkout and install directory. Restrict it to the node account, mode 0700 on Unix. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Configure at least one for its corresponding engine. All credentials must be distinct.                                     |

Leave `CHAT_EDIT` and `CHAT_INTERACTIVE` unset for read-only operation without interactive callbacks. Setting `CHAT_EDIT=1` permits edits for project turns on this node. `CHAT_INTERACTIVE=1` enables supported Claude decisions for the initiating user. An approval describes scope and byte counts only. Keep editing disabled when you need to inspect the patch first.

## Check before starting

```sh
node --experimental-strip-types chat/main.ts --check
```

Check the reported project, instance, engines and edit setting. The check may create the private state directory. It does not poll the Host, run a model or verify provider access. On failure, check paths, permissions and configuration without printing secrets.

Only after explicit approval to process live work, run the following command through the service manager. Live turns can incur provider charges.

```sh
node --experimental-strip-types chat/main.ts
```

Stop the process before replacing the installation. Keep the same node identity, checkout and protected state across restarts. Install an update in a fresh directory, repeat the check and keep the prior release for rollback. Never publish private state with the archive.
