# Verify a coding engine on a test host

[简体中文](sdk-acceptance.zh-CN.md) · [Worker setup](workflow.md) · [Acceptance record](../../deploy/pilot/ACCEPTANCE.md) · [Design](../design/delivery/sdk-acceptance.md)

Keep these results separate when reviewing a delivery.

| Command | Scope | Vendor contact |
| --- | --- | --- |
| `worker:check` | The configured worker and its local Git checkout | None |
| `worker:probe` | The selected project and its runner policy on the VibeOne host | None |
| `verify:sdk` | A new synthetic test project and a disposable repository | Only with separate billing acceptance |

## Rehearse before providing a key

Use an isolated, non-root test account with Git, Node 22.18 or later and npm in a verified source tree. Do not mount customer repositories, personal profiles, deployment credentials, sockets or production data. This command loads server and runner dependencies in the same test process. It opens no VibeOne server port. No project setting, plugin or inbound request can launch it.

```sh
npm ci --omit=dev --include=optional --ignore-scripts --workspace=@vibeone/server --workspace=@vibeone/runner
npm run -s verify:sdk -- --engine codex
npm run -s verify:sdk -- --engine claude
```

The installation needs access to approved dependencies or a populated cache. Both exercises themselves run offline. Look for `mode: offline`, `run: cancelled`, `provider: not-contacted` and `checkpoint: unchanged`. This verifies selection, the queue, the lease, cancellation and local file handling. It makes no claim about a vendor key, model availability or an actual completion.

## Optional provider test with charges

Only the responsible operator may run this after approving vendor access, budget, exact platform, retention and permitted egress. Review the [OpenAI Codex SDK](https://developers.openai.com/codex/sdk/) or [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) and its current terms. Use a dedicated, capped API key issued for this test. Configure the spending limit with the vendor. Each command requests one analyst job which may include several vendor requests. Cancellation or an error may still incur charges.

Choose **one** engine. Have your secret manager provide one private regular file, owned by the test user with mode `0600` or `0400` on POSIX. Supply an absolute path. Keep the other test variable unset. No tokens on the command line. No login sessions, forwarded vendor configuration or fallback engine. The prompt, synthetic order scenario and tool activity may be processed by the selected vendor.

For an approved Codex run only, with the dedicated key already provisioned, use the following command.

```sh
VIBEONE_TRIAL_CODEX_KEY_FILE=/run/trial/codex npm run -s verify:sdk -- --engine codex --accept-billing codex
```

For an independently approved Claude Code run, use its dedicated file.

```sh
VIBEONE_TRIAL_CLAUDE_KEY_FILE=/run/trial/claude npm run -s verify:sdk -- --engine claude --accept-billing claude
```

## Interpret the receipt

`provider: completed` requires a real SDK result with positive output usage, the unseen random marker from `scenario.txt`, a valid structured brief, an unchanged Git checkpoint and a matching success record from the temporary project. The result contains token counts reported by the SDK. Check the actual bill independently. Keep the JSON with the reviewed Git revision, platform and UTC time. It is an unsigned local report. The production project and the usage dashboard are unaffected.

On failure stop and check the reported category. A `possibly-billed` outcome requires checking vendor activity before any new attempt. The application requests cancellation at five minutes or on interruption and makes no automatic retry. Inspect the host for residual temporary files after an abrupt process or host stop. Revoke the test key. Verify actual worker access, cancellation during a run and permitted editing separately in an approved non-production project.
