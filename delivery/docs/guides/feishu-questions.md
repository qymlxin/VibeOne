# Ask one public Feishu question and review the reply

[简体中文](feishu-questions.zh-CN.md) · [Connections](connections.md) · [Business replies](source-replies.md) · [Design](../design/delivery/feishu-questions.md)

A shop asks for a refund export. The product team needs the permitted roles and the date used to group refunds. In **业务反馈 → 逐题追问**, ask about one of those topics at a time. A direct Feishu reply can show the public question beside the answer in **业务回复**. The reviewer chooses the corresponding internal question and writes the conclusion.

## Authorize one conversation

1. Use a Feishu enterprise **application bot** and the existing [official SDK event connection](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events). Subscribe to `im.message.receive_v1` and authorize [replying to a message](https://open.feishu.cn/document/server-docs/im-v1/message/reply). Check [private and group permissions](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/guide/faq). For mention-only groups, select the bot in the Feishu client for the initial message and each reply. The text `@` alone does not select the bot.

2. Check who can see messages in this chat and who can access the linked project. The public text contains the requirement key and question number. If either is confidential, leave sending disabled. Choose a dedicated test chat first.

3. In **接入配置**, include the conversation in the Feishu intake allowlist. Separately enable **允许人工回告业务方** with **回告会话白名单**, then **接收业务回复** with **接收回复的会话**. Both switches start off. Each list holds 1–100 distinct IDs within the intake list. Only their intersection is eligible for per-question prompts. Keep the app secret on the host. Apply the reviewed plan using [Connections](connections.md). This example is a project fragment with a secret reference.

```json
{
  "feishu": {
    "appId": "cli_shop",
    "secret": "SHOP_FEISHU_APP",
    "conversations": ["oc_orders", "oc_catalog"],
    "feedback": { "conversations": ["oc_orders"] },
    "replies": { "conversations": ["oc_orders"] }
  }
}
```

4. After activation, receive a **new original text message** from the customer in `oc_orders`. Link that inbox item to a requirement in definition. Add one or more clarification questions. Imported items, previously unbound originals, other chats and pasted IDs cannot provide the required bindings. `oc_catalog` only accepts ordinary intake in this example.

## Check the public text before each send

1. As a project member with product permissions, including an administrator, open the requirement overview. Choose **业务反馈** beside **需求来源**. Confirm the exact chat and original message. Choose **逐题追问**, an open internal question and one of six fixed public prompts covering scope, access, time, format, exceptions and acceptance. The internal question and public wording selectors start empty.

2. Review **对外全文** and **接收方** together. The destination label and internal question stay outside the public text. The application does not insert the original business text, names, internal notes or credentials into the message. If the public template is unsuitable, close the dialog. Changing the recipient, question, wording or reloading clears consent.

3. Only after checking the audience, tick the confirmation and press **确认发送** once. A normal text reply is sent to the authorized original. There is no automatic send, retry or AI execution. A withdrawn requirement, an active run or a changed scope prevents a new prompt. A provider may already have received an earlier in-flight request. Check the receipt before taking any further action.

4. Ask the **original sender** to use Feishu's reply action on that exact prompt. For group chats, also mention the bot. In **业务回复**, open the pending record. Check the business text, public question and internal context. A **直接回复 Q-2** label describes the parent message. The question and conclusion still start blank. Choose the fact the reply actually resolves, enter a conclusion and save. A human may decide it resolves another question or dismiss the reply. The [business reply guide](source-replies.md) explains follow-up requirements and withdrawal.

## Interpret receipts and missing hints

| What you see                | What to check                                                                                                                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No **逐题追问**             | Verify the product permission, definition stage, no active run, both grants at original intake and now, the same Feishu app and the original `om_` message. If the original lacked authorization, request a fresh message after activation.                                  |
| **平台已受理**              | Feishu acknowledged the message in the expected conversation. Check actual visibility separately. `direct: true` means the reply acknowledgement also carried the required parent evidence.                                                                                  |
| **结果待核对**              | Check the actual channel before any retry. An interrupted send can enter this state after 60 seconds. In **核对结果**, record the documented delivery or verified absence. This operation never sends. An operator-entered reference cannot establish a parent relationship. |
| Rejected or verified absent | Review a fresh preview and explicitly approve another attempt. At most five attempts share one original, requirement, question and open round across all templates. A different template or tab cannot resend an uncertain, accepted or manually confirmed attempt.          |
| No direct hint              | Check the sender, original, app, parent, chat, timestamps, question round and current grants. An ordinary eligible message can still be reviewed. If Feishu delivered no event, review the app subscription and mention permissions.                                         |

The [message model](https://open.feishu.cn/document/server-docs/im-v1/message/intro) must identify the same original `root_id` and a direct `parent_id` equal to the unique acknowledged prompt. Regular replies to the original, deeper replies, topic messages, conflicting edit information and copied question numbers provide no such evidence. A reply received before the acknowledgement is committed cannot acquire the hint on redelivery. Closing and reopening the question starts a new round. A mention placeholder such as `@_user_1` can appear in the received text and carries no identity proof.

## Project API

Use a [project member session](integration.md). In the example below, the feedback URL is `/api/projects/SHOP/requirements/SHOP-1/feedback`.

1. `GET` the feedback URL. In `FeedbackReport.targets`, select a target with `canAsk: true`. Append `/questions?source=<source>` and `GET` `FeishuQuestionMenu` for that source. This read accepts up to 60 requests per minute. It contains private question text and up to 15 open questions. Display only `options[].message` as the public text.

2. When `canSend` is true and after a human confirms, `POST` the following JSON to the **feedback URL itself**. Replace both 64-character examples with the actual `source` and the selected option's `review`. Use the matching `questionId` and `template`. Do not submit custom text or an address. The endpoint accepts up to 12 writes per minute and 4096 bytes per request. On a conflict, reload and ask for fresh confirmation.

```json
{
  "action": "ask",
  "source": "0000000000000000000000000000000000000000000000000000000000000000",
  "questionId": "Q-2",
  "template": "time",
  "review": "1111111111111111111111111111111111111111111111111111111111111111",
  "confirmed": true
}
```

3. Check `FeedbackReceipt.state` even on HTTP 200. On an accepted or manually confirmed question receipt, `direct` is a boolean. For pending replies use `GET /api/projects/SHOP/source-replies?requirement=SHOP-1`. Here `items[].direct`, when present, is an object containing `questionId`, `title` and the public `message`. No recipient ID is included in that object. Use the existing [manual decision command](source-replies.md) with the current requirement and reply versions.

## Offline rehearsal and tenant acceptance

Run these from the source checkout with the repository dependencies and Playwright browser installed. Choose a fresh directory for exported contracts. The isolated `ASK` project verifies the exact HTTP body against a local test double, invokes the official Feishu SDK event dispatcher twice for the same reply and requires one manual decision. No provider token or real message is used.

```sh
npm run verify:feishu-questions
npm run build
npm run test:ui -- e2e/feishu-questions.spec.ts
npm run contracts -- --dir .vibeone/feishu-question-contracts
```

This rehearsal cannot verify tenant permissions, group membership or the metadata returned by a particular Feishu deployment. Only after receiving explicit authorization for an isolated tenant, repeat the four manual steps with synthetic text. Verify one visible public message, no private question text, the expected recipient, the accepted receipt and one direct reply hint for the original human. Check a second person's reply, a nested reply and grant removal. Disable sending if the audience differs. If relationship metadata is incomplete, use manual review and keep automatic matching disabled for that message.
