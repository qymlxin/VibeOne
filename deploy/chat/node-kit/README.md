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

Allow extra space for npm’s cache and a second installation during upgrades. With this lock, the macOS arm64 test used about 777 MiB for installed dependencies and 315 MiB for the npm cache. Size varies by platform and SDK version.

## Configure one project

Inject the following environment variables through the service manager only at runtime. Keep secrets out of arguments, logs, messages and files in the working tree. Use dedicated, authorized API keys. Do not use browser cookies, subscription tokens, OAuth caches or shared logins.

| Variable                              | Value                                                                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `CHAT_ORIGIN`, `CHAT_PROJECT`         | Exact Host origin without a trailing slash, using HTTPS or loopback HTTP, and the project ID.                              |
| `CHAT_INSTANCE`, `CHAT_NODE`          | Stable node name and the project’s separate node credential. Never use a user access key.                                  |
| `CHAT_WORKSPACE`                      | Absolute reviewed checkout. Exclude secrets, links and local provider settings. Use a Git checkout for Codex.              |
| `CHAT_STATE`                          | Private absolute directory outside the checkout and install directory. Restrict it to the node account, mode 0700 on Unix. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Configure at least one for its corresponding engine. All credentials must be distinct.                                     |

Project IDs contain 1–48 ASCII letters, digits, underscores or hyphens and start with a letter. Node names allow the same characters up to 64, with no first-letter restriction. Each credential is 32–4,096 printable ASCII characters without spaces.

Optional routing uses `CHAT_SESSION_ROOTS`, the absolute path of an owner-only UTF-8 JSON file outside all checkouts and state (Unix mode 0600, at most 64 KiB). Use an array of up to 32 unique `["conversation UUID", "/absolute/checkout"]` pairs. Each checkout must be separate, without nesting or links. Configure while stopped before the first turn. A new checkout requires a new conversation, even after a context reset.

Leave `CHAT_EDIT` and `CHAT_INTERACTIVE` unset for read-only operation without interactive callbacks. Setting `CHAT_EDIT=1` permits edits for project turns on this node. `CHAT_INTERACTIVE=1` enables supported Claude decisions for the initiating user. An approval describes scope and byte counts only. Keep editing disabled when you need to inspect the patch first.

## Run offline diagnostics

```sh
node --experimental-strip-types chat/main.ts --doctor
```

The command prints one JSON line and exits with 0 if all eight checks pass or 1 on failure. Review the entries with `ok: false`. For `origin`, `project`, `instance`, `flags` and `paths`, check the formats above. For `credentials`, verify presence, length, permitted characters and separation of keys through the service manager. Never print the values. For `codexSdk` or `claudeSdk`, review the locked package installation. Both official public entry points must load even if only one provider key is configured.

`ready` applies only to static input checks and public SDK exports. No workspace or session files are inspected or created. This cannot verify Host connectivity, login, access to a model, remaining quota or billing. Run the separate filesystem check next.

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
