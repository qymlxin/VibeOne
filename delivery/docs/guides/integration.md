# Connect a customer project

[简体中文](integration.zh-CN.md) · [Installation](install.md) · [Example configuration](../../deploy/examples/project.json) · [Plugin SDK](../../packages/plugin-sdk/README.md)

## Try the contracts offline

```sh
npm run contracts -- --dir .vibeone/contracts
npm run verify:integrations
```

Export creates `openapi.json`, `setup.schema.json`, `project.schema.json` and `command.schema.json` in a new directory. The [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html) file covers public routes and the optional company draft webhook. Browser sessions and worker leases are private interfaces. Request schemas derive from the runtime validators. Read views are summarized, with full types in [views.ts](../../packages/contracts/views.ts). The server also checks URL policy, related entities, credentials, duplicates, roles and state transitions. `instance:check` validates configuration and secret references without contacting providers.

The integration exercise starts local HTTP services with new temporary credentials. It tests intake, role permissions, CI, approval, deployment dispatch, receipt, health, incident recovery and subscriptions. The business workload and external pipeline are simulated. No model request or real deployment occurs.

## Send the first ticket

Start the `SHOP` project from [installation](install.md) with `--intake`. In a second shell at the delivery module root (`delivery/`), send the [CloudEvents 1.0 sample](../../deploy/examples/ticket.json). The key stays out of the URL and curl arguments. Keep shell tracing off.

```sh
INSTANCE=${INSTANCE:-.vibeone/company}
BASE=${BASE:-http://127.0.0.1:4318}

printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_INTAKE_KEY")" |
  curl -fsS --header @- -H 'Content-Type: application/cloudevents+json' \
    --data-binary @deploy/examples/ticket.json "$BASE/api/hooks/SHOP/intake"

printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_OWNER_KEY")" |
  curl -fsS --header @- "$BASE/api/projects/SHOP/queue?kind=intake&scope=pending"
```

The first POST returns `id` and `duplicate: false`. Send the same event again and expect the original ID with `duplicate: true`. The second command reads pending messages with a member key. `source` and `id` identify the first intake for the project. Use a new event ID for a new message. `data.text` accepts up to 24,000 characters. Use HTTPS for optional source links.

Members can also submit a command using a unique key. Keep that key with the request when retrying. For the next distinct action, use a fresh key (in this example run `unset IDEMPOTENCY_KEY` first).

```sh
IDEMPOTENCY_KEY=${IDEMPOTENCY_KEY:-$(openssl rand -hex 16)}
printf 'Authorization: Bearer %s\n' "$(cat "$INSTANCE/secrets/VIBEONE_OWNER_KEY")" |
  curl -fsS --header @- -H 'Content-Type: application/json' \
    -H "Idempotency-Key: $IDEMPOTENCY_KEY" \
    --data-binary '{"type":"intake.add","text":"Check masked phone numbers on order download."}' \
    "$BASE/api/projects/SHOP/commands"
```

The command endpoint requires `Idempotency-Key` matching `[A-Za-z0-9_-]{8,128}` per project and member. For versioned commands, read `item.version` from `GET /api/projects/SHOP/requirements/SHOP-1` or use the entity version returned by the previous write. On 409 re-read the record and resolve the difference. Do not retry a changed request with the same key. Input limit is 512 KiB. Typical errors include 400 for malformed input, 401 for credentials, 403 or 404 for inaccessible resources, 422 for a business rule and 429 for rate limiting.

## Connect an existing work channel

- **Jira Cloud**. Set `jira` as in [project.json](../../deploy/examples/project.json), using the canonical `https://example.atlassian.net` form, numeric project ID as a string, uppercase key, one label and a unique secret reference. Configure a [signed administrator webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/) at `/api/hooks/SHOP/jira` with the corresponding secret (at least 32 random characters). Include the body, keep the original JSON bytes and `X-Hub-Signature`, subscribe only to issue creation and scope JQL to the project, for example `project = SHOP`. Use a dedicated project that all VibeOne project members may read. A routing label cannot enforce Jira visibility rules.

  **Before upgrading, [check creation samples locally](jira-visibility.md).** A matching labeled issue must include `issue.fields.security` set to JSON `null`. Omission returns `422 jira_security_missing`. Reconcile failed deliveries before switching routes.

  Create a [test issue](../../deploy/examples/jira.json) with the configured `delivery` label already applied. Check **Inbox → Jira**, then open the message and verify its `/browse/` link. Updates, events without the label and issues carrying a security level are skipped. Only the first creation is retained. The connector extracts text or supported ADF nodes without fetching attachments or comments. See [scope and limits](../design/delivery/jira.md).

- **GitLab Issues**. Register `/api/hooks/SHOP/gitlab` for work item events and generate a [signing token](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens) (generally available in 19.1). Store the full `whsec_` value under the key referenced by `gitlab.secret`. Use the numeric `projectId` and exact HTTPS `projectUrl` without a trailing slash. Preserve all three Standard Webhooks headers and raw JSON, and keep clocks synchronized within five minutes. Issue intake accepts signed open and reopen events explicitly marked non-confidential. For comment receipt, follow [the separate GitLab verification steps](gitlab-replies.md) before creating the issue. The [example](../../deploy/examples/gitlab.json) shows a payload. Retries and reopens preserve the first intake. The displayed name is the event actor. See [boundaries](../design/delivery/gitlab.md).

- **GitHub**. Set `github.repository` to `owner/repo` and `github.secret` to a dedicated key reference. Register the JSON webhook at `/api/hooks/SHOP/github` for Issues. Preserve raw bytes for [HMAC verification](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries). A signed ping is acknowledged. `opened` and `reopened` enter the same inbox once per issue number and repository.

- **Feishu**. Use a customer app with the official [long-connection event SDK](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events). Subscribe to `im.message.receive_v1` with the appropriate message permissions, and list the exact `chat_id` values in `feishu.conversations`. Only user text messages from those chats enter the inbox.

- **DingTalk**. Enable [Stream](https://github.com/open-dingtalk/dingtalk-tutorial-nodejs) for a robot. Use the client ID as `dingtalk.appId` and list exact `conversationId` values in `conversations`. Plain text callbacks are deduplicated by `msgId`. Each chat app belongs to one configured project. Both channels open outbound connections. New verified messages can be grouped using **同会话**. Receiving and grouping never send replies. Manual replies require separate configuration.

- **WeCom** uses the [official intelligent bot SDK](wecom-intake.md) to receive text over its own authenticated connection. Allow exact group and sender pairs or individual direct users. Verify corporate and time evidence before any missing-field exception. Use **同会话** to group originals. WeCom has no outbound feedback action.

- **Draft bot**. Choose one `bot.provider`. Use `enterprise` for a [company HTTPS service](intake-drafts.md), `ark` with a [Volcengine Ark](https://docs.volcengine.com/docs/ark/chat-api?lang=zh) model or endpoint, or `bailian` with an [Alibaba Cloud Model Studio](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) workspace, region and model. Use a separate provider key. Product members review the destination and 1–30 pending messages, up to 32,000 UTF-16 code units serialized. Cloud providers receive the selected texts and drafting instructions. A company service receives only those texts, the protocol version and a request ID. Review the draft before saving. The bot has no tools, repository access, execution rights or auto-approval.

```json
{"provider":"bailian","key":"BAILIAN_KEY","model":"replace-with-your-model","workspace":"replace-with-workspace","region":"cn-beijing"}
```

## Connect build and deployment systems

1. A CI job uses `quality.key` to POST a [build event](../../deploy/examples/build.json) to `/api/hooks/SHOP/builds` after all tasks have evidence and before code submission. Set `Content-Type: application/cloudevents+json` for the whole envelope. For binary mode, send the inner `data` as `application/json` with `ce-id`, `ce-specversion`, `ce-type`, `ce-source`, `ce-subject` and `ce-time`. Match the envelope to CDEvents metadata. Follow the [supported build profile](../design/delivery/builds.md).

2. Replace all example values. Match `quality.source`, the OCI package name, a SHA-256 digest, commit hash and the current requirement ID and revision. Obtain the revision from the person handing off the work or an authorized member. The CI credential can only report. Use one event ID per immutable report. Every required check must pass. Any failed check blocks approval. The latest accepted report is bound to code submission and locks the approved deployment artifact. This requires a trusted CI source. VibeOne cannot independently prove what code was built.

   For an opt-in [source check](../design/delivery/build-source.md), set `quality.requireRunnerTree` to `true` for a project with an editing worker. Review and commit the exact [exported patch](workflow.md) on its recorded base. At the trusted build step, before generating files, capture the actual checked-out [commit and root tree](https://git-scm.com/docs/gitrevisions). Keep the CI workspace clean and avoid unreviewed inputs.

   ```sh
   COMMIT=$(git rev-parse --verify 'HEAD^{commit}') || exit 1
   TREE=$(git rev-parse --verify "${COMMIT}^{tree}") || exit 1
   export COMMIT TREE
   ```

   Pass the two values in `customData.commit` and `customData.tree`. Never copy the expected tree from the runner into the CI report. The build panel links the submitted snapshot to the latest started editing role. Missing evidence or a failed edit blocks review. For a mismatch inspect source, branch and merges, rebuild the intended snapshot and send a new event ID. Leave this policy off if the team normally changes the files after export. This is a consistency check with trusted CI.

3. For deployment, `environments[].delivery` is `webhook` with an HTTPS URL, a `signingKey` for outbound requests and a different `receiptKey` for the environment callback. Keep credentials and environment scope independent. A manual environment is allowed only outside production. Configure at least one check from the same environment. Operations staff must keep the existing target and checks stable through closure or rollback.

   The [sample project](../../deploy/examples/project.json) sets `"promotionPath": ["preview", "canary", "live"]`. This requires `quality`. Use 2–6 different existing environment IDs. Only the final target may be production. After a successful receipt and fresh checks the operator posts `{"type":"release.promote","id":"SHOP-1","version":24,"nextEnvironment":"live","evidence":"Preview verified"}` to the member command endpoint using the actual revision and evidence. Then submit a separate plan for the next environment. A changed policy or target pauses the path. See [multi-environment verification](../design/delivery/promotion.md). Omit this property for single-target delivery.

4. The pipeline verifies exact bytes and destination with `readDeployment`, deduplicates the attempt durably and runs an approved deployment procedure for that exact artifact. Never evaluate user text as commands. A two-hundred-series HTTP status acknowledges the request. POST a [receipt](../../deploy/examples/receipt.json) to `/api/hooks/SHOP/receipts/live` with `Authorization: Bearer …` using the environment receipt key after checking the real outcome. Preserve the request’s `requirement`, `attempt` and `artifact` verbatim. For rollback the artifact is already the fallback. Send `success` and durable evidence of the result. Replay identical receipts only.

5. An uncertain attempt is never automatically resent. Look up the attempt in the pipeline, confirm the actual target state and reconcile via the matching authenticated receipt. Do not fabricate a success to release the environment. For audit-driven extensions configure `subscriptions` with a dedicated signature key and event groups. Subscribers receive identifiers and event metadata, without customer body text or code. See the [receiver example](../../packages/plugin-sdk/README.md) and [local pipeline fixture](../../scripts/partner-lab.ts).

The sample `live` environment includes [Kubernetes image verification](kubernetes.md). Configure the actual workload and receiver or remove `resources[].image` for a generic pipeline. Keep the receiver's signing, receipt and cluster keys separate. When enabled, the evidence includes the observed digest, UID and generation.

For metrics, Alertmanager and resource-specific details see the [operations guide](operations.md).

## Read a delivery snapshot

After `release.close`, use a project member credential for `GET /api/projects/SHOP/requirements/SHOP-1/evidence`. `hasEvidence` on the detail view indicates that an archive exists. A missing archive returns 404, including historical deliveries without a snapshot. A failed integrity check returns 409. An event subscription key alone cannot read the archive.

The response contains `snapshot` and `sha256`. To verify, compute SHA-256 over the UTF-8 bytes of `JSON.stringify(snapshot)` in returned property order without whitespace or a trailing newline. The browser exports exactly those bytes. A saved trusted checksum detects later changes. This does not authenticate the file. Secure both parts as internal data, especially where evidence text may be predictable.

`io.vibeone.delivery.v1` records IDs, approval history, zero-based acceptance criteria, execution checkpoints, delivery attempts, related recovery events and observations across all verified steps. Prior steps record recovery IDs under `promotion.verification`. The top-level recovery list covers the final deployment. Text evidence and artifact references are hashed. Validated CI package identities are included. See the [allowlist](../../packages/contracts/evidence.ts).

## Retain questions in the scope

Add `questions: ["Include archived orders?"]` next to `value` in `requirement.create` or `requirement.update`. An update appends new entries. Use `requirement.ask` with `question` to add one later. Read `item.clarifications` from the detail view, then submit `requirement.answer` with `questionId`, `outcome` (`answered`, `excluded`, `reopened`) and a nonblank `note`. Include the requirement ID, latest version and a distinct idempotency key for each edit. A retained question needs an answer or a reason for exclusion before confirmation.

## Direct follow-ups

A product member creating a change can add `"follows":{"id":"SHOP-1","version":14,"reason":"Support another region"}` to `requirement.create`. Use the current confirmed version. A conflict leaves selected messages available. Read `GET /api/projects/SHOP/requirements/SHOP-1/links?offset=0` with a member token. Each page returns 40 direct relationships, origins first. `via` identifies a `scope` change or an `incident` whose ticket was linked to a different requirement. The same pair may have multiple incidents. `subject` distinguishes the underlying records. The optional `follows` in a new delivery snapshot contains a SHA-256 digest of the reason. Earlier archives stay unchanged.

## Incoming business replies

[Business replies](source-replies.md) opt selected GitHub and [GitLab](gitlab-replies.md) issue comments and Feishu threads into human review. Set the inbound scope independently from the outgoing feedback policy. A reply can remain pending until its verified original has been linked.

For Feishu originals approved for both directions, [ask one public question](feishu-questions.md) from the definition stage. Verify the outgoing audience, question number and fixed public text. A verified direct reply can show the parent question for manual review.

## Reply to a verified source

An administrator can enable manual replies in [Connections](connections.md) for selected channels. This is off by default. Review the scope, configure credentials on the host and activate the change. Collect a **new** signed ticket or official chat event and link it to a requirement. An earlier import, a pasted link or a different organization cannot supply a destination. Removing the authorization disables further sends.

For GitHub, GitLab and Jira Cloud use the separate comment token reference displayed in the plan (`feedback.token`). Grant access only to read the chosen issues and add comments. For Jira use the scoped service account API token, `feedback.cloudId` and the exact site. For Feishu and DingTalk list the allowed subset of incoming conversation IDs (`feedback.conversations`). The app must have messaging permission. Feishu replies to the original message. DingTalk uses `feedback.robotCode` and a matching group callback. Check membership and visibility with the customer before enabling replies.

In the requirement overview a product owner or administrator opens **业务反馈**, selects the original destination and checks the entire text. Only the tracking ID and a fixed progress or clarification message are sent. Confirm each attempt. A receipt means the provider accepted it. Verify actual visibility in a test channel. For missing responses, look up the provider record first and reconcile with a reference. Reconciliation does not send anything. A confirmed miss or refusal allows a fresh attempt while the message is still applicable, up to five attempts. Do not retry ambiguous deliveries.

## Require a reviewed repository merge

In the CI connection, enable **核对仓库合并记录**. Set the canonical HTTPS project URL with exact case (without `/` or `.git` suffix), numeric ID, platform and protected target branch. Provide a dedicated read credential on the service host as `quality.merge.token`. Grant [GitHub pull request read access](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) or [GitLab project API read access](https://docs.gitlab.com/api/merge_requests/). For manual configuration this is the `merge` field inside `quality`.

```json
{
  "provider": "gitlab",
  "projectUrl": "https://code.example/shop/orders",
  "projectId": 640,
  "branch": "main",
  "token": "SHOP_MERGE_READ"
}
```

1. Apply the [reviewed patch](workflow.md) in a clean clone. The [review host](review.md) can prepare a verified draft. Open a pull request or merge request in the same repository with a title beginning with `[SHOP-1]`. Replace the example ID with the exact requirement ID. Run the protected branch approval process in the repository and merge. Enforce required reviewers and independent approvals there.

2. From trusted CI, build the final merged commit and send the actual `commit` and numeric `change` (PR number or project-local MR IID) in `customData`. For runner tree matching, also send the exact `tree`. A merge that changes that tree requires another review cycle. A fork, an open change, an unreported merge SHA or an unrelated branch cannot qualify. GitLab's explicit squash SHA is accepted only without a merge SHA.

3. In the task view expand the build checks and inspect the verified link. The newest received build must pass. Duplicate delivery uses the same event ID. To repeat a failed lookup use a new event ID. Frozen delivery evidence records the platform, project ID, number and SHA-256 of the JSON array `[projectUrl, branch]`. No repository token, title or conversation is included. See the [verification rules](../design/delivery/merge.md).

## Inspect workload and prerequisite pages

Use the project member bearer token and the project prefix `/api/projects/{project}/`. The OpenAPI export includes both response shapes. A rejected combination is an error. Compare `total` with `offset + items.length` before requesting more rows.

- For [iteration workload](iteration-workload.md) request `GET iterations/{id}/workload?view=members` or `?view=tasks&owner=dev1`. Keep the returned `stamp` for capacity changes. An unsplit requirement has no `task`.
- For [prerequisites](requirement-dependencies.md) members can request `GET requirements/{id}/dependencies?view=history`. Only product members or administrators can request `?view=candidates&q=export` for an editable requirement.

Administrator `GET members` returns roles and state. `POST members` requires local invitations to be enabled and cannot change a fixed identity. Issuance and reset can return a one-time code. Never put this response in logs, shared build output or an HTTP cache. Hand it to the intended user privately using the invitation flow described in the [installation guide](install.md).
