# Deliver a requirement

[简体中文](workflow.zh-CN.md) · [Setup](install.md) · [Iteration planning](iterations.md) · [Integrations](integration.md) · [Operations](operations.md)

Follow the order export example in the [demo](http://127.0.0.1:4317/#/VO/work/VO-128/overview). The demo contains examples at all nine stages. To walk through the entire process, create a new requirement in `VO` and use one of the non-production demonstration environments. The sample HTTP check measures this local service only. An empty project needs its own environment and resource before release.

## Human responsibilities

| Project role | What the person does |
| --- | --- |
| `product` | Triage, draft, confirm scope, plan and close iterations and take part in design. |
| `developer` | Design, plan, implement, submit changes and propose releases. |
| `reviewer` | Review designs and code, sign off acceptance, approve releases and return work. |
| `operator` | Dispatch approved releases, run checks, reconcile incidents and confirm delivery. |
| `viewer` | Read project data, manage personal favorites and mark notifications read. |
| `admin` | All project actions, including retrying subscriptions, subject to independence rules. |

Membership grants access to project content, including source messages, audit items and returned agent results. Put sensitive work in a separate project. Naming an owner does not grant permissions. Agents have roles for one execution, never human sign-off rights.

The [personal filter](../design/delivery/ownership.md) 我负责 combines open requirements you own with unfinished tasks assigned to you. Items are ordered by priority, then by earliest due date. Ready tasks have yet to start, are in development, have all prerequisites complete and can be started by the assigned person with no active AI run on the requirement. Work already in progress has its own count. Choosing a row with open assignments goes to its task list. To plan across members, [review team workload](iteration-workload.md).

For two requirements that can be developed in parallel but must ship in order, [record a delivery prerequisite](requirement-dependencies.md). Check both directions in **需求池 → 依赖**. A downstream release plan waits for final delivery of every prerequisite.

If the scope needs reconsideration before release, [withdraw the requirement and restore it later](requirement-withdrawal.md). Product members and administrators can remove it from active work with a recorded reason. The original stage and reviews remain available.

For a change of role or a departure, [hand over active responsibilities](ownership-handover.md) before or after access is revoked. Product members and administrators can move coordinators and open tasks together while retaining prior decisions and evidence.

Open [我的通知](notifications.md) for assignments, decisions, due dates and changes on requirements you follow. Marking an item read keeps the underlying work and approvals intact.

## From tickets to a release

1. In 收件箱 select related messages, for example a customer asking for exports and an operator asking to mask phone numbers. Combine them into one requirement. Attach later context to the existing item. Record why irrelevant input was dismissed. A product member can optionally ask a [draft bot](integration.md) to extract a title, scope, criteria and questions. Review suggestions before saving. The editable questions field accepts one per line. Remove unwanted suggestions.

   For a previous help desk, [import a reviewed CSV](ticket-imports.md). Select the new rows in the batch to continue with the same manual steps.

   Filter by source, search by the ticket key, then press Space on a checkbox. Change source to collect more context, for example from Feishu. Search, source and pagination preserve selections within the same state. Use 已选 to review the entire set before merging up to 30 messages. Changing the triage state clears that set. Integrations can request `queue?kind=intake&scope=pending&source=jira`.

   See [VO-123](http://127.0.0.1:4317/#/VO/work/VO-123/overview) for the clarification step. Members other than viewers can raise issues before scope confirmation. Keep up to 15 per requirement, each up to 480 characters. Product members and administrators consult the requester and record answers or explicit exclusions. Reopening requires a reason and retains the prior decision. Settle every question before confirmation. Keep sensitive data out of questions and answers. Subsequent SDK collaborators receive current questions and effective answers.

2. Confirm priority, owner, due date and measurable outcomes. For example, export only filtered orders, mask phone numbers and reject unauthorized downloads. Confirmation freezes this scope. When scope changes, product members can choose 新建跟进 in the overview and explain the change. The new requirement starts with its own scope, tasks and reviews. Both pages link to the other requirement.

3. Save a design with a prototype or a testable interaction description, actual validation evidence and risks. Split implementation and validation into tasks with owners and dependencies. Optionally [link tasks to frozen acceptance criteria](criteria-map.md) and review any gaps. Each criterion still requires its own test. Example order: export authorization, server job, download UI, permission tests, monitoring. Submission freezes this plan. The reviewer can approve it or send it back for a new version.

   Before another sign-off, [compare the updated design and frozen task plan](design-comparison.md) with the earlier submission.

   [Resolve review findings](review-threads.md) against the submitted pages, tasks and change evidence. Returned findings remain open until an eligible reviewer verifies the revision.

   When adopting a suggested plan, review the owner of each task before saving. Developers and admins can perform all task roles. A reviewer can also take a QA task and an operator can take an SRE task. In development, a product member or developer can hand over an unfinished task with 改派. Record progress and remaining work. Check the original plan under 方案与评审 and the reason under 动态.

4. Complete prerequisites before starting dependent tasks. For every finished task, provide evidence such as a reviewed commit and test result. Completing an AI run does not close the task. [Preview the impact](task-rework.md) before reopening a prerequisite. Downstream completion evidence becomes invalid. Recover the original record from the affected task when an audit reference is available. End active AI runs before changing the plan or stage.

5. Submit code with change evidence. When `quality` is configured, the [build](integration.md) must match the latest eligible revision and required checks. Review the changes and test the criteria separately. A return at either stage must specify work to reopen. [Check eligible reviewers](review-availability.md) before submission and on the current requirement. With `separateReviews`, authors of the active design cannot approve that design. Task finishers cannot approve code or acceptance. Submitters cannot sign their submission. These checks cover identities recorded in VibeOne. Also enforce independent review in Git.

   On the overview, record observed evidence for every criterion. The latest pass, failure or block replaces that criterion’s status. Review previous attempts by expanding the author and time. All criteria must pass before approval. A return archives the round and resets progress. The [acceptance design](../design/delivery/acceptance.md) describes the protocol. If the QA role was run on this submission, use its proposed cases in the result dialog. Only a reviewer can record an observation.

6. Select a configured environment, artifact and distinct fallback. Write down the deployment and rollback strategy. Confirm approval before dispatch. Production always requires a different approver and an authenticated pipeline receipt. An approved plan reserves the project environment. Before dispatch, a reviewer can return the work to development. After dispatch, reconcile the attempt before taking any other action.

7. In 发布与运维 wait for success, resolve related incidents, then run all configured checks within ten minutes of confirmation. Each check must have started after the successful receipt and the latest related recovery. Save the closing observation. A rollback requires its own request, approval, dispatch and receipt. Success returns the work to development. Choose 生成跟进收件 on an incident. When that ticket is attached to a different requirement, both overviews link to each other with the incident title. Use 查看全部关联 for longer lists. The original delivery archive stays unchanged.

   With [a promotion path](../design/delivery/promotion.md), each plan locks its environment and reviewed build. At an intermediate target use 通过本环境 to record the outcome, preserve measurements and release the environment. Prepare a new plan and fallback for the next target. Repeat approval, dispatch, receipt and checks. Only the last step permits 确认交付. Review previous steps under 之前的发布记录. A new build after rework or rollback must start again at the first step.

## Review project delivery

Project administrators and product members can open **发布中心 → 交付度量**. Use the [report guide](project-flow.md) to reconcile UTC delivery periods, production receipts, current incident-linked work and resolution intervals with their source records. Download the summary with the selected evidence page.

## Connect a coding worker

For a dedicated Linux host, follow [Install and test the systemd worker](worker-service.md). Manual startup is described below.

For a first deployment, [rehearse an SDK job](sdk-acceptance.md) on an isolated test host using only synthetic data. The default rehearsal contacts neither vendor. Keep any separately authorized paid trial outside the production worker.

Use a dedicated, isolated machine and OS account for each trusted project repository. A single worker with one persistent checkout root per project keeps all roles on the same workspace. Do not share the platform database, container socket, deployment access, home directories or production secrets. The worker must reach the platform and the chosen vendor. Enforce network and filesystem boundaries outside the SDK. Treat repository instructions and model output as untrusted.

On the worker install the locked dependencies from the same VibeOne revision. Point `VIBEONE_REPOSITORY` at a clean, trusted local Git repository with a committed HEAD. Keep `VIBEONE_CHECKOUTS` outside it. Supply the project `runnerKey` as `VIBEONE_RUNNER_TOKEN`. Provide one or both customers’ API keys. The example uses only Codex.

```sh
npm ci --workspace=@vibeone/runner --omit=dev --ignore-scripts
export VIBEONE_ORIGIN=https://delivery.example
export VIBEONE_PROJECT=SHOP
export VIBEONE_REPOSITORY=/srv/source/orders
export VIBEONE_CHECKOUTS=/srv/work/orders
export VIBEONE_RUNNER_TOKEN_FILE=/run/secrets/shop-runner
export OPENAI_API_KEY_FILE=/run/secrets/shop-openai
npm run worker:check
npm run worker
```

Install from the delivery module root (`delivery/`) on a dedicated host. The workspace selection installs the worker without the web server. Keep the runner token and each provider key distinct. Mount them outside the source and all checkouts. `worker:check` performs an [offline rehearsal](../design/delivery/worker-check.md) under the checkout root. It requires disk space for one local shallow clone, removes that copy, and prints only the project, engine names, preview setting and result. A successful check does not confirm connectivity, remote credentials or SDK entitlements. `worker` repeats it on startup before the first poll.

For Claude Code use `ANTHROPIC_API_KEY_FILE`. Plain `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and `VIBEONE_RUNNER_TOKEN` also work instead of their corresponding file variables. No model key belongs in project JSON. Calls use the [Codex SDK](https://developers.openai.com/codex/sdk/) or [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview), including their own runtimes. No account import or alternative coding transport is supported. Check vendor terms, access, data policies and spending limits before enabling a project. A job can incur charges even if interrupted.

## Request AI assistance and inspect the result

- Request a single role or a sequence. 方案共创 hands the designer’s result to an architect and then a planner. Review validation evidence and tasks before adopting. 开发与自检 runs an eligible coding task and hands changes to read-only review and QA. 交叉复核 runs review and QA during review or acceptance. Each step uses the selected engine. Failure stops the sequence. No engine fallback or automatic sign-off.

- The selected vendor receives task context and may inspect the checkout. Only frontend, backend and general development roles may edit it. SRE work can include an explicit preview of measurements and unresolved counts. It cannot operate the cluster. Leave `VIBEONE_SHARE_DIFF` unset unless all project readers may view the bounded patch preview. Summaries, file names and token usage can still be stored.

- The first job clones the committed HEAD locally and removes its origin. Later jobs reuse this checkout. They do not sync a newer branch or include the source worktree’s uncommitted files. A checkpoint stores the base commit and a cumulative Git tree. Stop on mismatches. After cancellation, timeout or a lost lease inspect partial writes before retrying. Do not discard the checkout or its metadata.

- Open the successful run, expand the change section and copy the exact export command on the worker. Use a new directory outside the source and checkout roots. Export verifies replay against the recorded tree and writes `manifest.json` and `changes.patch` (nonempty, at most 16 MiB). Inspect content and sensitive files before transferring it. Apply to the exact base in a clean review clone, run tests, commit and submit through the company Git process. The platform never pushes automatically.

```sh
npm run runner:export -- --requirement SHOP-1 --base "$BASE_COMMIT" --tree "$REVIEWED_TREE" --to /srv/review/SHOP-1-v1
```

When the project verifies repository merges, download the ticket from the same checkpoint. Follow the [review host guide](review.md) to verify the local commit and optionally create a draft on GitHub or GitLab.

## Walk through a page prototype

Open [VO-125](http://127.0.0.1:4317/#/VO/work/VO-125/design) in a fresh demo and choose 验证原型. Switch between desktop and phone, fill a sample field, and follow each primary action in order. Inspect loading and empty states, then select error and retry. Browser layout checks render all pages at 320 and 720 CSS pixels across four states. Verify wording and behavior yourself, then record a pass or note necessary revisions. Trial values are discarded. The action buttons simulate navigation only.

Add up to six pages in the design form or edit screens proposed by the designer in AI collaboration. Keep real customer information out of examples. List elements, form fields and summaries accept plain text only. Every prototype requires a passing record before submission. Set `requirePrototype: true` on a project, or initialize with `--prototype`, to require screens even when normally optional. A revision requires another walkthrough. A passing layout check does not establish functional coverage. [Design and limits](../design/delivery/wireframes.md).

![Prototype walkthrough and device controls](../images/prototype.png)

## Limit project SDK execution

The [sample project](../../deploy/examples/project.json) sets `runnerPolicy` to allow both official engines in read-only mode, with a pool of 30 daily role starts. For a Codex-only pilot set `"runnerPolicy":{"engines":["codex"],"readOnly":true,"dailyStarts":10}` in that project. Validate with `instance:check` and restart the service. Set `readOnly` to `false` when customers have authorized editing on an isolated checkout. Omit `dailyStarts` to remove the local daily cap. Without this object only the existing role, SDK availability and workflow rules apply.

The server counts a role when a worker acquires its lease. It reserves pending steps so the whole flow fits before it is admitted. Unstarted steps are released if the flow stops. Even failed starts count until the next UTC day. An assignment already issued may finish after settings change. The service cannot impose a monetary cap on either provider. Configure account-level spending controls separately. The intake bot is independent. See the [policy design](../design/delivery/runner-policy.md).

## Monthly allowance and SDK usage

Set the optional `runnerPolicy.monthlyStarts` from 1 through 3100000 in the reviewed runner connection form or project file. For example, with `dailyStarts` 8 and `monthlyStarts` 100, six starts today, 96 this month and one pending step, only one more role can start. Both budgets apply independently across the project, including queued follow-up roles. UTC midnight resets the daily count. UTC midnight on the first of a month resets the monthly count. Reservations follow queued work across both boundaries. Confirm the intended policy after a restore, since activity since the restored snapshot is absent.

Open AI runs → AI usage as a project administrator or `GET /api/projects/{project}/usage?days=30` with a member credential. Choose 7, 30 (default), or 90 dates including today. The chart counts role leases by UTC start, including failures and interruptions. A day selection filters the engine and role display. Export always includes the complete selected interval with project code and demo flag. Treat this report as internal data. It does not include intake bot calls or charges.

`started` counts leases. `reported` counts stored results with both SDK counters. Totals cover only these results and use `null` when none reported. Zeros are real measurements. Compare SDK reports separately, since input and caching semantics vary. There is no independent provider reconciliation or mid-run token cutoff. See [design and SDK references](../design/delivery/usage.md).

## Operator handoff and read-only commissioning

In **AI 执行 → 执行器接入**, a project administrator checks the intended server origin, project code and write policy. Enable an absent worker in 接入配置 first. Select exactly the providers that will be configured on the worker. One worker serves this project. The JSON is a constraint on its independent environment settings. Keep the file private, review it and place a regular copy outside the VibeOne source directory. The browser never requests a credential or a local checkout path. Demo files are rejected.

Prepare the worker as described under [Connect a coding worker](#connect-a-coding-worker). Independently set the expected `VIBEONE_ORIGIN`, `VIBEONE_PROJECT`, credential mounts and repository locations before running these commands from the delivery module root (`delivery/`). Replace `SHOP` with your project code.

```sh
npm run worker:check -- --from "$HOME"/SHOP.worker.json
npm run worker:probe -- --from "$HOME"/SHOP.worker.json
```

`check` stays offline. `probe` repeats the local checks and uses the project runner token for one read-only platform request. A successful probe reports `localCheckout`, `platform` and `readOnly`. Neither command claims a lease, registers presence, sends repository data or contacts a model provider. TLS, redirects, a wrong project, mismatched keys or policy errors stop commissioning. Recheck the independent environment, network and approved configuration. Never disable TLS verification. A changed write policy or newly restricted engine invalidates the planned poll.

Only after approval and cost review, start the process below. It can immediately claim queued work and incur vendor charges. Before opening to the team, use a clean test project, synthetic data and a read-only role. Confirm the successful output in the original requirement. Refresh the handoff page. An online engine signals an active heartbeat. A receipt links to the last successful usage-bearing task started in the last 30 UTC days. Missing counters are different from zero. Verify charges separately. Existing deployments without a handoff can run `npm run worker:probe` with their independently prepared environment. See the [design](../design/delivery/worker-setup.md).

```sh
npm run worker -- --from "$HOME"/SHOP.worker.json
```
