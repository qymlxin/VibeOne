# Project limits for SDK work

The [OpenAI API limits guide](https://developers.openai.com/api/docs/guides/rate-limits/) distinguishes usage and request limits. [Claude Agent SDK cost tracking](https://code.claude.com/docs/en/agent-sdk/cost-tracking) describes how SDK estimates relate to billing. VibeOne counts only role starts under its own control. One role may generate several provider requests. Customers still configure spending controls and review authoritative bills with their providers. No new SDK parameters or alternate transport are needed.

## Optional policy

An administrator can set `runnerPolicy` in each project. The default permits the two existing engines, follows normal role permissions and imposes no additional daily ceiling. `engines` is a unique nonempty subset of `codex` and `claude`. `readOnly` locks out all roles that can edit files and all flows that would start one. `dailyStarts` optionally sets 1–100000 starts per project per UTC day. It covers every member including admins. It excludes the separate draft bot and manual actions. The API, runner assignment and automatic handoff all enforce it. No substitution when an engine is restricted.

## Accounting within the command transaction

Before admission, count started records for this project and day using an index. Reserve every queued role and future step, including continuations of a running flow. A three-step sequence requires three free starts at admission. Mark a start at the durable assignment to a worker. A failed or cancelled started role still counts. Cancellation, failure, timeout and interrupted chains release unused reservations. Never deduct twice when handing off. On restart or UTC rollover derive activity from stored runs. When a policy is tightened, apply the new admission rules and recheck before disclosing a prompt. Do not interrupt or repeat a previously leased action. A reduced cap can interrupt queued work.

## Interface and checks

Show a compact status in AI 执行 and the launch dialog when policy is enabled. It lists UTC date, actual starts, reserved steps, remaining starts, scope and a text equivalent of progress. Preview the selected number of roles before sending. Disable conflicting submissions with a specific reason, retain cancellation and show a restricted engine separately from connection failure. Reuse the workspace loading, error and retry states. Validate the #runner-policy prototype at 320–1280 px, with both themes, keyboard, free and full capacity, one forbidden engine, read-only and a three-step sequence. Exercise direct API submission, claim after changes, failed handoff, cancellation, project isolation and UTC boundaries.
