# Project usage and diagnostics

[简体中文](insights.zh-CN.md) · [Interactive study](insights.html) · [Optional client Apps](continuity.md) · [Original turn summary](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/components/trajectory/TurnSummaryBar.tsx)

## Product boundary

The original desktop showed token counts in individual turns. Keep that detail available in chat. Add **用量与诊断** as a removable client App with an explicit **查看项目用量** command. Authorize only an aggregate read for the current project. Use a narrow Host service in the App SDK. No raw credentials, SQL access, event subscriptions, background refresh, remote metrics exporter, billing integration or model calls. Disabling the App removes the command and its transient data. Chat, lookup, dispatch and approvals remain available. Use the same UI in the browser and desktop. No settings required.

Use the existing sheet, project palette and keyboard focus. Lead with a period selector for seven or thirty days, including today in UTC. Show prompt and completion token counts and how many turns supplied usage. Compare the last seven or thirty daily turn counts. Offer an accessible table or explicit day labels alongside the graph. Separate all-time engine totals, current status counts and anonymous Host health from the period summary. Refresh explicitly, discard late responses on project changes and show loading, no history, unavailable usage, offline and retry states. At 320 px everything wraps without horizontal scrolling. Test light and dark themes, keyboard activation and a very large decimal total.

## Deployment

Include [the standalone bundle](../../../examples/chat-plugins/insights/) in the [reviewed catalog](apps.md) alongside the other Apps selected for this deployment. It declares only `insights.read`. Select **项目插件**, then **信任并启用 用量与诊断** and **查看项目用量**. Only that user gesture may invoke `insights.current`. A period change or expanding daily details reuses the local snapshot. To refresh, select **返回项目插件** and run the command again. Closing the dialog aborts the command. A failed request stays in the catalog with a retry message. Choosing **停用 用量与诊断** removes the entry point.

## Host projection

`GET /v1/projects/{project}/resources/insights/current` accepts the primary project member's Bearer authorization, including a viewer. Reject unrelated projects, paired device credentials, node credentials, alternate resource IDs and parameters. One request returns one read-only snapshot. Never return individual turns, prompts, replies, steps, commands, error text, file names, titles, identifiers, provider handles, configuration, prices or exact timestamps. The only dates are UTC calendar days. Do not partition usage by user or session. The section about [OpenTelemetry token metrics](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/README.md) informed the input and output split. No telemetry is sent.

| Field                  | Meaning                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`        | Host database schema version, currently 1                                                                                                                                                                                       |
| `members`, `agents`    | Human members in the active policy and configured project agents, respectively                                                                                                                                                  |
| `sessions`, `archived` | All sessions in the project and its archived subset                                                                                                                                                                             |
| `node`                 | `{online,engines}` using the same configured runner and 45-second freshness threshold as space. Only `codex` and `claude` may appear. Offline means an empty list. Poll input flags are transient and cannot be inferred later. |
| `total`                | All retained turns, including archived sessions and cancellations produced by clearing the queue                                                                                                                                |
| `last7`, `last30`      | Current status and reported usage of turns created during each UTC period                                                                                                                                                       |
| `days`                 | Exactly 30 entries, oldest first, each with `date` in YYYY-MM-DD and the same metric fields                                                                                                                                     |
| `engines`              | Fixed `codex` and `claude` keys with all-time metrics by the assigned engine, including work that never ran                                                                                                                     |

Each set contains numeric `turns`, `queued`, `running`, `cancelling`, `cancelled`, `failed`, `interrupted`, `succeeded`, `contextErrors` and `reported`. The seven statuses sum to `turns`. Only the stored `context_error` code contributes to `contextErrors`. Count each retained turn once, including each participant in a multi-agent dispatch. Exclude private document archives, plugin data and any work outside the project.

Use nonnegative decimal strings for `input` and `output` to preserve exact token totals beyond [JSON’s interoperable integer range](https://www.rfc-editor.org/rfc/rfc8259#section-6). Only completed reports containing both SDK usage counters increment `reported`. Display missing usage when `reported` is zero, even though both accumulator strings are `"0"`. A reported zero is a real value. Never infer missing tokens, cost, model identity or limits.

## Implementation and verification

Keep aggregation off the normal space path and away from writer locks. The personal Host reuses its verified read-only WAL connection. Revalidate dynamic project ownership inside the snapshot, bound the task to four seconds, check cancellation by row and accumulate in 128-bit integers to avoid [SQLite integer overflow](https://www.sqlite.org/lang_aggfunc.html). Go shares the bounded search pool, uses a four-second deadline, a read-only PostgreSQL snapshot and [exact aggregate sums](https://www.postgresql.org/docs/current/functions-aggregate.html) with at most 62 engine and date groups. No materialized usage table or additional write work.

Use synthetic Host messages to check project and credential isolation, absent and zero reports, status totals, exact large counters, UTC boundaries, archive and cancellation semantics, node freshness, response size and independent writer activity during a 25,000-turn read. Verify opening the App is the only trigger for the request apart from explicit refresh and retry.

To measure the Go path, set `CHAT_TEST_DATABASE_URL` to a disposable PostgreSQL database. From `services/chat` run the command below. This opt-in test uses 48 concurrent in-process HTTP handlers with 25,000 synthetic reports, one or two Host instances and ten interleaved space requests. It excludes external network and gateway time.

```sh
CHAT_TEST_HISTORY_LOAD=1 go test -count=1 -run '^TestInsightsLoad$' -v ./internal/host
```

For the local Host, run the following from `crates/local-host`. It creates a temporary SQLite database with 25,000 turns. Each scenario measures one, eight and 24 simultaneous reads of a summary or a history window while making ten ordinary space requests. The personal Host accepts at most 32 in-flight requests. This probe deliberately leaves room for the normal workspace. Timings include the in-process HTTP handler and JSON. No gateway, external client or model is involved.

```sh
cargo test --release --locked measure_local_history_reads -- --ignored --nocapture
```
