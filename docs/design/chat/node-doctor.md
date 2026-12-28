# Offline diagnostics for the execution node

[简体中文](node-doctor.zh-CN.md) · [Earlier environment check](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/provider-probe.md) · [Execution node](execution-node.md) · [Source archive](node-kit.md)

## Operator experience

Run `node --experimental-strip-types chat/main.ts --doctor` from the standalone node directory. In a checkout use `apps/runner/chat/main.ts`. The command takes no further arguments. It returns one JSON line on stdout, with exit status 0 if every static check passed or 1 if any failed. Retrying recomputes everything. There is no persistent report.

```text
{"mode":"offline","ready":false,"checks":[{"id":"origin","ok":true},{"id":"project","ok":true},{"id":"instance","ok":true},{"id":"credentials","ok":false},{"id":"flags","ok":true},{"id":"paths","ok":true},{"id":"codexSdk","ok":true},{"id":"claudeSdk","ok":true}],"unchecked":["filesystem","host","login","models","quota"]}
```

Interpret `ready` only as **offline checks passed**. Display the failed IDs and the following local guidance. Keep the unchecked items visible even on success.

| Fixed ID                | What to review when false                                                                                                                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `origin`                | Use the exact HTTPS origin or loopback HTTP origin without a path or trailing slash.                                                                                                                                                   |
| `project`               | Use an ASCII letter followed by up to 47 letters, digits, underscores or hyphens.                                                                                                                                                      |
| `instance`              | Use 1–64 ASCII letters, digits, underscores or hyphens.                                                                                                                                                                                |
| `credentials`           | Configure the project node key and at least one dedicated provider API key through the service manager. All must be distinct, each 32–4,096 printable ASCII characters without spaces. Never paste credentials into a support message. |
| `flags`                 | Leave `CHAT_EDIT` and `CHAT_INTERACTIVE` unset or use `0` or `1`.                                                                                                                                                                      |
| `paths`                 | Set absolute paths for the workspace and state, plus a normalized absolute session mapping path if supplied.                                                                                                                           |
| `codexSdk`, `claudeSdk` | Check the official package installation from the trusted lock. Both public entry points must load even if one engine is configured.                                                                                                    |

## Contract and privacy

Share the existing pure input rules with `settings`. The doctor only consumes explicit node variables, combines all credential checks into one result and exports booleans. It never prints values, selected engines, paths, IDs from configuration, exception text, SDK messages or stack traces. Do not inspect directories, mappings, SDK internals, operating system credentials or other applications. Do not create state, search PATH, start programs, connect to a Host, request a model, inspect OAuth or add a transport. No new Host endpoint, App permission or auto-install.

Load the normal public package roots for [Codex](https://developers.openai.com/codex/sdk/) and [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart) independently. Inspect only the exported `Codex` and `query` function types. Never instantiate, call or modify them. An import failure affects its corresponding check. Each existing adapter exposes only a boolean for this check. Keep all SDK imports inside the approved adapters. Defer normal worker imports until the operator selects `--check` or live operation, so a missing dependency cannot prevent this diagnosis.

`--check` still checks operator paths and mappings and may create the private state directory. Only explicit live operation can serve Host work. Neither diagnostic mode verifies login, account access, model eligibility, quota or billing.

## Prototype and verification

Before implementation a CLI prototype covered all 256 combinations of eight checks using synthetic values. Each result fit one line under 512 bytes with no input values. Node loaded the locked public exports with read access limited to the checkout and no filesystem writes or process spawning. The disposable home stayed empty.

Check shared validation against existing settings with valid and invalid synthetic input. Run the CLI with filesystem permissions restricted to the checked-out code and package imports. Verify stable order, all failed checks together, missing SDKs, malformed arguments, output redaction, no workspace or session I/O, unchanged `--check` and the packaged installation. Never test against real accounts.
