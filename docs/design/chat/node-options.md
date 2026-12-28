# Execution node input options

[简体中文](node-options.zh-CN.md) · [Interactive study](node-options.html) · [Host v1](host-v1.md) · [Current poll](../../../apps/runner/chat/host.ts)

## Scope

The [original onboarding UI](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/onboarding/OnboardingModal.tsx#L103) helped users identify available agents. The new view only uses the current project's authenticated registry. Borrow the distinction between a [recent node heartbeat](https://kubernetes.io/docs/concepts/architecture/nodes/#node-heartbeats) and the work a node can accept. No discovery process, CLI invocation, file inspection, login or credential checks, SDK initialization, version probe or model request. An online indicator cannot verify account access, supported models, account limits or billing.

## Additive v1 response

The existing primary-member `GET /v1/projects/{project}/space` returns `agents`, `sessions` and `engines` as before. Add `inputs`. No query change, new request or grant. Do not send instance names, timestamps, keys, provider configuration, model lists or project contents to a new destination. The device view and plugin summary are unchanged.

| Response                                 | Interpretation                                                                                                     |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `engines: []` and `inputs: []`           | No configured node or last valid contact at least 45 seconds ago. No stale options.                                |
| Nonempty `engines`, no `inputs` key      | Older v1 Host. Optional inputs are unknown.                                                                        |
| Nonempty `engines` and `inputs: []`      | Current node declared no optional inputs. Only text with default effort is confirmed.                              |
| Nonempty `engines` and nonempty `inputs` | A subset of `["effort","jpeg"]` in that fixed order. Applies to every reported engine on this single project node. |

The existing node poll accepts one or two distinct engines and an optional nonempty set of one or two recognized input names. Omission replaces any previous declaration. Keep the current [Codex](../../../apps/runner/chat/codex.ts) and [Claude Code](../../../apps/runner/chat/claude.ts) adapters' public SDK options. `effort` covers the supported low, medium and high choices. `jpeg` covers the existing limit of two JPEGs at 512 KiB each. An empty array in the read model does not change the poll request contract. A node lacking an option cannot claim a turn requiring it. Queued work retains all inputs and its place, including while offline. The next poll remains authoritative.

## Storage and compatibility

Keep one auxiliary row per project in each Host. Write input flags with the instance and exact native contact timestamp in the authenticated poll transaction, even if another turn is already leased. A rejected or rolled-back poll has no effect. A valid heartbeat or finish renews matching input flags without changing them. Join on project, instance and contact timestamp in the same online check as engines. A changed marker without a corresponding declaration yields no optional flags. A different instance must wait for both the existing freshness check and lease protection. The 60-second work lease remains separate from the 45-second presence window.

Use a [SQLite foreign key](https://www.sqlite.org/foreignkeys.html#fk_actions) with delete propagation when removing a personal node. The [offline importer](../../../crates/history-import/src/main.rs) rejects triggers and views, so keep both schemas free of new triggers or views. Use [PostgreSQL write results](https://www.postgresql.org/docs/16/queries-with.html#QUERIES-WITH-MODIFYING) within the existing per-project lock. No schema version bump, extra client polling or PostgreSQL round trip. An upgraded database has no prior input flags. Older node requests work immediately. The [Rust CLI](../../../crates/chat-cli/src/view.rs) ignores extra properties and the [desktop verifier](../../../clients/desktop/verify-workbench.mjs) projects only sessions.

## Interaction and checks

In **设置 → 执行节点**, show online status, latest live SDK names, explicitly reported input types and the limits of the heartbeat. In the composer, show a quiet waiting message below the input only when the selected image or effort lacks a current declaration. Keep the selection intact and allow queueing. Do not treat connection errors or missing fields as confirmation. A stale or missing node does not erase the draft.

Use synthetic scenarios for an online pair, one option, text only, missing metadata and offline. Check 320 to 1100 px, light and dark, keyboard operation, draft retention and queueing. Test both Hosts with alternating old and new polls, changing capabilities during a lease, an unauthorized node, stale and replaced instances, a second project, old client decoding, old table data and two PostgreSQL replicas. No provider traffic.
