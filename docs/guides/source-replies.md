# Review business replies

[简体中文](source-replies.zh-CN.md) · [Connections](connections.md) · [Channels and feedback](integration.md) · [Design](../design/delivery/source-replies.md)

A reply is a message attached to a previously verified original. A product member or administrator decides whether to cite it when resolving a question or to create a separate follow-up. Replies start disabled. Receiving one never sends a message, starts an AI task, drafts work or changes the requirement. Outbound **业务反馈** has a separate scope and requires explicit confirmation each time.

## Choose a source

Use an approved test project first. An administrator can open **集成与插件 → 配置接入**, add or fully replace the relevant connection, then select **接收业务回复**. Follow the [host plan and activation steps](connections.md) and protect the plan as internal data. A replacement must include every option to keep. The sample below is a fragment of a project definition for direct configuration. Replace all identifiers and use dedicated secret references.

```json
{
  "github": {
    "repository": "shop/orders",
    "secret": "SHOP_GITHUB_SIGN",
    "replies": {
      "repositoryId": 408,
      "authors": [
        81,
        83
      ],
      "serviceId": 82
    }
  },
  "feishu": {
    "appId": "cli_example",
    "secret": "SHOP_FEISHU_APP",
    "conversations": [
      "oc_orders",
      "oc_catalog"
    ],
    "replies": {
      "conversations": [
        "oc_orders"
      ]
    }
  }
}
```

### GitHub.com Issues

1. Use one dedicated JSON webhook per project on `/api/hooks/SHOP/github`, with **Issues** and **Issue comments** enabled. Replace `SHOP` with the project code. Keep the exact raw body, `X-Hub-Signature-256` and `X-GitHub-Event` intact. Use a distinct random signing secret of at least 32 characters. See [signature validation](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) and the [issue comment event](https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_comment).

2. Match `repository.full_name` and numeric `repository.id` to the selected repository. Allow 1–100 trusted human `comment.user.id` values in **允许回复的用户 ID**, one per line. A human-looking account can still be used by automation. Check ownership and remove accounts used by robots. Exclude the service account. Its numeric ID is required when outbound posting is also enabled. Receive-only access needs no comment token.

3. Start with a new signed `issues` event for `opened` or `reopened`. Each subsequent `issue_comment` with `action=created` must match the original issue number, immutable ID and API address. Sender and author must match. Pull requests, edits, deletions, application-mediated comments, bots, service authors and VibeOne feedback text do not enter the queue. Changing a displayed issue number or reusing an old URL never transfers a binding.

### GitLab Issues

Follow [verified GitLab replies](gitlab-replies.md). Require a confirmed audience, a dedicated read-only account and a supported GraphQL schema. Only eligible signed new issues and new top-level text comments qualify. Verify the exact target release before enabling receipt.

### Feishu

For approved originals with both inbound and outbound grants, [ask a public question](feishu-questions.md) and check the direct reply beside its public wording. The reviewer still chooses the internal question.

Use the existing [official SDK long connection](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events) for `im.message.receive_v1`. Allow a subset of 1–100 incoming `chat_id` values in **接收回复的会话**. Check the app permissions with the customer in an isolated conversation. The current app ID, conversation, [root and parent IDs](https://open.feishu.cn/document/server-docs/im-v1/message/intro), text type and original human sender's Open ID must match the policy. A nested reply may reference a different parent within the same root. A new message sent without the platform reply action remains ordinary intake.

In a selected conversation, unmatched or malformed replies are skipped. Other allowed conversations keep ordinary intake behavior. [Jira Cloud](jira-visibility.md) and DingTalk have no verified inbound reply binding in this version. Their existing intake and independently authorized posting flows continue. Do not use copied links, names or text matches to connect replies.

[WeCom](wecom-intake.md) accepts only new text for independent review in the inbox. A quoted message grants no reply binding or outbound permission.

## Check decisions and evidence

1. Only new verified originals received while this option is active can acquire a binding. CSV imports, pasted tickets and originals already stored before activation cannot. A reply arriving before its original is ignored. Verify the original first, then use an authorized redelivery if available. Re-deliveries preserve the first text and decision. Each key includes the VibeOne project. Add the repository and comment IDs for GitHub, the GitLab origin, project and note IDs for GitLab, or the app, conversation and message IDs for Feishu. Original messages already dismissed do not take new replies.

2. Open **收件箱 → 业务回复**. Review the external text as untrusted input of up to 12,000 UTF-16 code units. If the original is pending, link it to the correct requirement first. Its replies follow that link. The requirement overview has a scoped **业务回复** action beneath the original. Do not copy customer secrets or unverified instructions into internal answers.

3. During definition, select one open question and write an answer or a reason to exclude it from scope. Wait for active AI execution to finish. After confirmation or delivery, create a new follow-up with a reason and a fresh definition. The original version and archive stay intact. Withdrawn work or an inactive source cannot take the reply. Leave it pending or give a reason to dismiss it. A changed requirement, authorization or decision requires a fresh review.

4. Compare **已处理** with the clarification history using the local eight-character reference. Reopened questions retain prior decisions. The full reference is recorded with the decision. A future delivery archive can include `replySha256` for evidence, calculated over the reply's local ID, source ID, provider, author ID, external ID, posting time and text as a JSON array. The digest identifies the evidence stored by this installation. A provider edit or deletion does not rewrite the stored copy.

Protect the instance, backups and downloaded plans under the customer's retention policy. The reply queue restricts raw text to product members and administrators. Project members may see the linked original, audit actions and the human conclusion. Only the conclusion can enter the existing clarification context for a subsequently requested coding task. Reply ingestion itself triggers no outbound feedback, plugin dispatch or draft call.

## API and local checks

Use project credentials as in [Integration](integration.md). `GET /api/projects/SHOP/source-replies?status=pending&offset=0&requirement=SHOP-1` returns `items` and `more`, newest local update first. Omit `requirement` for the project. `status` accepts `pending` or `reviewed`. Use offsets from 0 to 1,000,000 in steps of ten. A concurrent decision can move results between pages. Refresh before acting. The endpoint limits requests to 60 per minute.

Submit one command to `POST /api/projects/SHOP/commands` with a fresh `Idempotency-Key`. Replace the example IDs and versions with the page values. Reuse the key only when retrying the identical operation. For a follow-up, place the same `reply` reference under `requirement.create.follows`, with a reason, `items: []` and no draft. To dismiss, use `intake.dismissReply` with the reply `id`, `version` and `reason`.

```json
{
  "type": "requirement.answer",
  "id": "SHOP-1",
  "version": 3,
  "questionId": "Q-1",
  "outcome": "answered",
  "note": "Use the completed refund date.",
  "reply": {
    "id": "0000000000000000000000000000000000000000000000000000000000000000",
    "version": 1
  }
}
```

Run the following in a checkout with dependencies and the configured Playwright browser installed. The tests use local signed requests and the official Feishu dispatcher without connecting to a provider. Export contracts to a new directory. Real delivery permissions and visibility still require a customer-approved sandbox.

```sh
node --experimental-strip-types --test tests/replies-*.test.ts
npm run build
npm run test:ui -- e2e/replies.spec.ts
npm run contracts -- --dir .vibeone/reply-contracts
```
