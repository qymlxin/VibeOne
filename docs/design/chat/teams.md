# Start a conversation from a team preset

[简体中文](teams.zh-CN.md) · [Host v1](host-v1.md) · [Terminal](portable-cli.md) · [Original implementation](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L1157-L1223)

A team preset is an ordered list of new project agents and the title of one empty conversation. Each agent has a fixed engine. The first member is the default recipient. Existing project access rules apply to all the new agents and to the conversation. The operation sends no messages, creates no tasks and transfers no SDK identity, provider configuration, history or hidden context. Project membership and human permissions do not change.

## Source and client behavior

The previous [onboarding flow](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/onboarding/OnboardingModal.tsx#L320-L325) and [project action](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/spaces/SpaceOverview.tsx#L1005-L1023) selected `fullstack-squad`. The earlier kernel used a second template for every unknown ID. Name it `dev-test` explicitly and reject unknown IDs. Preserve the original Chinese strings in [one shared client data file](../../../packages/chat-presets/teams.json), an array of `{id,title,members:[{name,role}]}`. Hosts never load templates. Optional clients can offer different roles without changing the Host.

| Preset and title | Ordered members and responsibilities |
| --- | --- |
| `fullstack-squad` · 全栈协同研发群 | 架构师 handles planning, interface design and risk. 全栈开发 implements and tests frontend and backend changes. 代码审查 checks quality, security and performance. |
| `dev-test` · 研发测试协同群 | 研发助手 investigates and implements changes. 测试验证 writes and runs automated regression tests. |

Before submission show the project, title, names, roles, engines, default recipient and the fact that all agents will be newly registered in this project. An existing name is a conflict. Let the operator review the current roster and create a conversation using existing members separately if desired. Never silently bind a matching name, grant extra rights, create hidden direct conversations or send a starter prompt. A registered engine may be offline.

## Atomic Host command

Use `POST /v1/projects/{project}/commands` with a primary human user, matching Origin, JSON and a new `Idempotency-Key` UUID. Only an administrator of this project may apply or replay the command. Reject a viewer, ordinary member, paired device, App or execution node. The wire format does not include a preset ID.

```json
{
  "type": "team.create",
  "title": "研发测试协同群",
  "members": [
    {"name":"研发助手","role":"代码分析、实现与问题排查","engine":"codex"},
    {"name":"测试验证","role":"编写并执行自动化回归测试","engine":"claude"}
  ]
}
```

Require 2–8 ordered member records and the exact fields above. Apply existing title, name and role limits of 240, 64 and 2,048 UTF-8 bytes respectively before trimming. Reject empty values, unknown fields, duplicate JSON keys, NULs, malformed lists and engines other than `codex` or `claude` with 400. Both [SQLite](../../../crates/local-host/src/schema.sql) and [PostgreSQL](../../../services/chat/internal/host/schema.sql) enforce `UNIQUE(project,name)`. A trimmed name already used in that project or repeated within the submission conflicts with 409. Titles can repeat.

Acquire the current project lock, recheck authorization and check the actor-scoped receipt before attempting insertion. In one [SQLite transaction](https://www.sqlite.org/lang_transaction.html) or [PostgreSQL transaction](https://www.postgresql.org/docs/current/tutorial-transactions.html) create one fresh agent per member in order, the conversation and its ordered membership, and the receipt. Return `{"id":"SESSION_UUID"}`. Roll back every row on failure. Identical bytes with the same key return the original result. A changed payload with that key conflicts. No fallback to a series of independent requests.

## Terminal preview

```sh
vibeone-chat team list
vibeone-chat team VO dev-test codex,claude
vibeone-chat team VO dev-test codex,claude --apply --confirm "$DIGEST"
vibeone-chat --retry "$REQUEST" team VO dev-test codex,claude --apply --confirm "$DIGEST"
```

Listing is offline. Use one engine for all members or one per member in preset order. Require administrator access to preview or apply. Preview makes no writes and prints the origin, user, project, exact roster and SHA-256 confirmation digest. Bind the digest to origin, user, project, preset and exact command. Confirm only after review. The Host remains authoritative for name conflicts. If delivery is uncertain, manually retry only the identical confirmed command with its original request UUID. An unsupported Host may reject the request. Upgrade it before using this operation.

## Verification

A disposable SQLite prototype using the existing schema forced a collision on the final member. No new member, conversation, receipt or turn survived. A subsequent valid request returned the same ID on replay, preserved member order, created zero turns and rejected modified input and role downgrade. Test the same rollback on both Hosts, concurrent replicas, conflicting names, stale confirmations, unknown presets, mixed engines, invalid field counts, authorization, old Hosts and the complete CLI preview and apply path. Keep UI layout and keyboard checks in the workbench design.
