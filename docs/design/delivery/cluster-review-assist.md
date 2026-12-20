# Read-only review assistance in the cluster

[简体中文](cluster-review-assist.zh-CN.md)

## Decision and references

Keep the review panel replaceable through the project App catalog. The trusted Go host owns membership, policy, leases, validation, audit and the independent human decision. Request only the current requirement and the narrowly scoped review actions exposed by the host. The panel must never receive the repository, workspace credentials, raw instructions, worker addresses or a general API client. Hiding the panel leaves human review available. Disabling assistance in project policy stops new machine access and new requests. Already issued work may continue on its isolated host until its next failed heartbeat. Keep expiry cleanup active.

Reuse [the existing worker](../../../apps/runner/worker.ts), [its SDK adapter](../../../apps/runner/sdk.ts) and [the strict runner contract](../../../packages/contracts/runner.ts). Only the public [Codex SDK](https://github.com/openai/codex/tree/main/sdk/typescript) and [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript) are eligible. The optional worker needs its own Node runtime, reviewed code checkout and restricted operating system environment. The Go service and browser receive no model credentials. SDK settings and path checks alone cannot isolate an untrusted repository. Use a dedicated low-privilege host, isolate secrets and network egress, allow only reviewed sources and leave diff sharing off. There is no alternate model transport.

## Contract

Enable per project with a distinct machine bearer token, allowed engines and a positive daily start limit. The default is off. Keep `GET /api/runners/{project}/check` side-effect free. Use the existing `poll`, `heartbeat` and `finish` POSTs, with strict fields and at most 512 KiB. An idle poll returns JSON null. An assignment always has role `reviewer` and can reference only that project. Refuse explicit write policy. A missing optional readOnly flag permits the original worker without a saved plan. Prefer a reviewed worker plan with readOnly enabled.

Use the host command transaction, idempotency and audit for `run.queue` and `run.cancel`. A developer, reviewer or administrator may request a review during design review or code review. Check the current version and recheck assignment, membership, allowed engine and capacity at claim. The requester or an administrator can cancel. A running cancellation sends a stop signal at heartbeat and wins over late success. Never apply a suggestion, record a human verdict or trigger deployment.

## Coordination and privacy

[PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html) serialize short scheduling transactions per project. [Partial unique indexes](https://www.postgresql.org/docs/current/indexes-partial.html) guard one active request per requirement and one leased request per project. Lock the requirement before queueing or human edits. The machine path checks its version without acquiring a conflicting requirement lock. Human edits check active work even when the panel or machine credential is disabled. Independent projects can proceed concurrently.

Use database time. Reserve UTC daily starts when queueing and count every claim, including unsuccessful attempts. Limit the pending queue to 20 and pending time to 15 minutes. An instance is online for 40 seconds. A live 45-second lease prevents replacement even after presence expires. Store only its digest. The worker normally beats every four seconds. Stop extending at one hour. Sweep expired work periodically and on poll, report an interruption for audit, and never automatically resubmit a potentially billable job.

Construct the prompt from bounded requirement fields when claimed. Clear the optional instruction at claim or termination. Validate reviewer-only output and checkpoint syntax. Ignore raw tool messages and retain at most 100 generic progress labels. Do not retain file lists, diffs, token counts, checkpoints or prompts. Only current reviewers, administrators and a still-authorized requester see suggestions and progress. Treat every suggestion as untrusted plain text. Recent history is limited to ten entries per requirement. Audits carry identifiers and controlled labels only.

## Verification

Use isolated PostgreSQL schemas and concurrent clients to test races, cancellation, stale leases, budget, expiry, redaction and authorization. Check wire compatibility using a temporary local Git repository and dummy credentials with `worker:probe`. Synthetic poll and completion fixtures exercise both engine identifiers without starting an SDK turn. No paid execution is part of this test.

## Replaceable review panel

The [state prototype](../../../prototype/delivery/cluster-review.html) sits below the requirement metadata in Overview. Use the host theme, keyboard focus and wrapping plain text. Show stage, online engines, remaining UTC daily starts, revision and recent advice. Require a click and confirmation covering possible cost and data disclosure before requesting work. Never retry automatically. Refresh manually when idle, poll briefly while running, and clear stale results on context changes. Offer retry on read failure. Manual review remains available offline.

The App requests `workspace.read` and `review.assist`. An operator configures a separate project runner and an administrator installs and grants the App. Reading and queueing require both. Finish or cancel active jobs before disabling the last App with this grant. The host exposes constrained review actions and status for the selected requirement. Permissions gate platform APIs. Same-origin JavaScript still requires operator review. Keep runner settings and model credentials out of manifests.

## Enable the optional worker

1. Add `"runner":{"key":"VO_REVIEW_RUNNER","engines":["codex","claude"],"dailyLimit":5}` to the same project policy on every Go API replica. Keep only authorized engines. Use a project ID of 2 to 12 uppercase letters or digits starting with a letter. Supply a random project token of at least 32 characters as `VO_REVIEW_RUNNER` through the API secret manager. Use distinct login, intake, delivery and model credentials. With Compose, explicitly map this variable under the api service environment. Keep it out of event workers.
2. Use the same source revision and Node.js 22.18+ on an isolated host. Follow the [runner settings](../../guides/workflow.md) for `VIBEONE_ORIGIN`, `VIBEONE_PROJECT`, `VIBEONE_REPOSITORY` and `VIBEONE_CHECKOUTS`. Mount the same project token via `VIBEONE_RUNNER_TOKEN_FILE` and the authorized `OPENAI_API_KEY_FILE` or `ANTHROPIC_API_KEY_FILE` separately. Keep `VIBEONE_SHARE_DIFF=0`. Run `npm ci --workspace=@vibeone/runner --omit=dev --ignore-scripts` and `npm run worker:probe`. Check origin, project and read-only policy. Run `npm run worker` only when jobs and charges have been approved.
3. Follow the [deployment guide](../../guides/cluster-deploy.md) to stage `examples/cluster-plugins/review-assist`. A project administrator reviews permissions and installs it in the plugin center. Open a requirement submitted for design or code review, choose an engine in Overview and confirm. Verify suggestions, code revision and audit history before independent human approval. To retire it, finish or cancel jobs, disable the App, stop the dedicated worker and rotate the token.
