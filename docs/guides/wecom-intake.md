# Receive WeCom text in the inbox

[简体中文](wecom-intake.zh-CN.md) · [Connection plans](connections.md) · [Intake review](intake-drafts.md) · [Design and SDK review](../design/delivery/wecom-intake.md)

Use a dedicated WeCom intelligent bot in API long connection mode for a single project. A permitted new text enters **收件箱** for human review. There is no public WeCom webhook, business reply, upload, media download, historical import, automatic draft or coding action. A quoted message contributes only the new text. It cannot bind a clarification reply to an existing requirement.

## 1. Verify the package and prepare a test project

The workspace uses [`@wecom/aibot-node-sdk` 1.0.6](https://github.com/WecomTeam/aibot-node-sdk/blob/80615b987ef69c6028ad764924609247c0725955/package.json) and its public `WSClient`. The [official plugin](https://github.com/WecomTeam/wecom-openclaw-plugin/blob/main/package.json) references the same SDK. The package declares MIT. Retain the applicable license and notices when redistributing. Review [the protocol](https://developer.work.weixin.qq.com/document/path/101463) and validate the customer’s edition, authorization and data handling policy before production. The workspace requires outbound DNS and TLS access to `wss://openws.work.weixin.qq.com` on port 443. It uses the SDK default endpoint and verifies certificates. Synchronize host time. Run one active connection per bot.

On a clean source checkout use the repository lockfile and install with lifecycle scripts disabled. Registry audits use the public npm registry and are separate from the local rehearsal. The reviewed change added the SDK and `eventemitter3` without changing existing dependency versions. The initial production and full audits reported zero known advisories. `npm audit signatures` verified 385 registry signatures and 115 attestations in the reviewed installation. These are point-in-time results. Recheck on the exact release and review any change to the SDK before deploying.

```sh
npm ci --ignore-scripts
npm audit --omit=dev
npm audit
npm audit signatures
```

## 2. Apply the least access needed

In **集成与插件 → 配置接入 → 业务收集 → 企业微信**, enter the enterprise and bot IDs. Use only IDs confirmed by an authorized administrator from the enterprise directory or an approved test callback. If no verified value is available, leave that conversation disabled. Display names and copied group links are insufficient. Keep both missing-field options off for the first trial.

- **群聊与发言人** takes one `chatid userid` pair per line. `wr_orders chen` allows only `chen` in `wr_orders`. Repeat the group for another speaker. A member permitted in a different group or in direct chat gets no additional access.

- **私聊用户 ID** takes one `from.userid` per line. Confirm that each ID belongs to a person authorized for this project. Never add the bot, a service or shared account. The SDK cannot tell whether a human account has been automated.

- At least one group pair or direct user is required. Each list allows up to 100 unique entries. The plan editor limits each list to 4,400 characters. Each ID uses 1–100 ASCII letters, digits or `._@-`. Match case exactly. Wildcards and duplicate entries are rejected. The bot ID and secret are dedicated across the instance.

For a manually managed installation, this fragment belongs inside the selected project. Replace the identifiers. The `secret` field refers to a dedicated host credential. Supply its value through your secret manager as a single line of 8–4,096 printable ASCII characters without spaces. Keep all credential values out of the form, JSON and source control.

```json
{
  "wecom": {
    "corpId": "ww_example",
    "botId": "aibot_orders",
    "secret": "SHOP_WECOM_SECRET",
    "groups": [
      {
        "chatId": "wr_orders",
        "userId": "chen"
      },
      {
        "chatId": "wr_orders",
        "userId": "luo"
      }
    ],
    "directUsers": [
      "lin"
    ],
    "allowMissingCorp": false,
    "allowMissingTime": false
  }
}
```

### Review and activate a downloaded plan

Use **加入方案 → 核对方案**. The browser posts the listed IDs to the workspace for validation. Protect the plan and history as internal data. A replacement is complete, including every permission and exception to keep. Run the following as the instance owner. Adapt the directory and filename to the deployment.

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- plan --dir "$D" --from "$F"
```

Check the fixed destination, `groups`, `directUsers`, the two exception flags, policy digests and `feedback: false`. For each missing operator reference, supply a private regular file named exactly `$D/secrets/<name>` from the review. Stop the service after the normal backup. Repeat the plan and require empty `missing` and `issues`. Substitute the reviewed approval below, then [restart the service using the deployment method](connections.md).

```sh
APPROVAL=REVIEWED_DIGEST
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

## 3. Establish what the tenant actually supplies

Use a customer-approved sandbox with only the test bot and named people. In **集成与插件**, check **企业微信** for **已连接**. The administrator sees the most recent text check for this session. Submit a fresh, distinct, non-sensitive sentence in one authorized group as the approved user. Wait for the platform to deliver it, then refresh the page. Repeat for a direct user separately. Keep other traffic off during this test. A later callback can replace the diagnostic.

| Check | Interpretation and next step |
| --- | --- |
| 已认证，等待授权文本 | Check bot access and text delivery. Media or an absent callback cannot prove a missing field. |
| 最近一条授权文本已收件 | Keep strict settings. Open the source in the inbox and verify corporate evidence and time sent. |
| 缺少企业 ID | The authorized callback lacks `from.corpid`. Require the tenant to verify its dedicated bot and each sender independently. If this risk is accepted, enable **允许缺少企业 ID** alone. The sender’s enterprise remains unverified. |
| 缺少发送时间 | `create_time` is absent. Without it, age and pre-connection history cannot be established. If accepted, enable **允许缺少发送时间** alone and require manual age checks. |
| 缺少企业 ID 和发送时间 | Both protections would be reduced. Only enable both after separate approvals for each risk. Leave intake off if either proof is mandatory. |
| 格式、身份、时间不符 | Review the assigned bot, current user, chat, configuration, clock and official callback schema. Exceptions never waive a mismatch. |
| 消息已收过 | The first accepted text and its conversation remain unchanged. Test again with a fresh message. |

The [SDK text type](https://github.com/WecomTeam/aibot-node-sdk/blob/main/src/types/message.ts) allows an absent `create_time`. The [WeCom parser](https://github.com/WecomTeam/wecom-openclaw-plugin/blob/main/src/message-parser.ts) also treats `from.corpid` as optional. Only genuinely omitted fields qualify. Null, blank, malformed or contradictory values remain blocked. A present timestamp must be a positive whole number of Unix seconds, at or after the authentication second, no more than five minutes old and no more than one minute ahead. Frames are bounded to 256 KiB. The expected callback is `aibot_msg_callback` with `headers.req_id`, `body.msgid`, `body.aibotid`, `body.chattype`, `body.from.userid` and `body.msgtype` equal to `text`. `body.chatid` must be present only for groups. Use nonempty `body.text.content` up to 24,000 UTF-16 code units. Extra envelope, body or sender fields outside the reviewed schema are rejected. Temporary response URLs and quoted content are discarded.

### Accept or decline a limited deployment

1. Re-approve and restart after any exception change. Repeat with fresh text. Expect **已按兼容设置收件**. **收件箱 → 企业微信** shows **未附企业 ID** or **未附发送时间** exactly where evidence is missing. Review group and direct messages independently. If another required check is missing, keep the message out of production.

2. In that same sandbox, test an unlisted sender, the approved sender in another group and an unauthorized direct chat. Confirm zero additional receipts. A lack of provider delivery alone does not prove server-side filtering. Exercise the rejection cases below locally too. No test requires disabling TLS or collecting raw payloads.

3. Send two distinct permitted messages in one group and use **同会话** to collect them. Open the originals before creating or linking work. The full grouping key separates projects, enterprises, bots, chat types and destinations. The short group label is a digest prefix. Deduplication uses project, bot and `msgid`. A later delivery cannot move or rewrite the first receipt.

4. Compare **交付自检 → 消息连接** with **渠道收件**. A connected client and a receipt in the last seven days under the current policy are separate checks. The policy digest includes the credential reference, never the value. Rotating a value under the same reference requires a fresh manual verification. A limited receipt proves only that the configured policy accepted it.

All project readers may see accepted text, user ID, original message ID and available timestamps. Restrict membership and backup access accordingly. A separately enabled `intake` subscription can receive event metadata including a local subject digest and actor `channel:wecom`, without the text or raw routing identifiers. Explicitly reviewed [drafting](intake-drafts.md) sends the selected text to the configured provider. Keep sensitive information out of submitted content.

## 4. Disconnect, revoke or recover

An unanswered subscription times out after 15 seconds. The SDK retries network failures at most ten times and never retries a rejected authentication in the same session. A replacement session, a failed write or a terminal error stops intake. On interruption, check the host and bot ownership before restarting. There is no historical backfill. Confirm any missed messages with the business owner.

For immediate suspension stop the workspace before rotating or disabling the bot. The process resolves credentials at startup. A provider-side change may leave an existing session alive until a disconnect or rejection is observed. Revoke the old secret at the provider, replace or remove the connection through the host plan, restart and verify fresh authorized and denied cases. [Rollback](connections.md) restores the previous configuration only. Do not reactivate revoked credentials or permissions. Prior records remain subject to the project’s retention controls.

## 5. Rehearse locally

In a checkout with installed dependencies, the first command runs synthetic policy, activation, API and SDK tests. Only a mock server on `127.0.0.1` receives SDK traffic, with synthetic credentials and a plain local test socket. The test asserts that only subscription and heartbeat commands leave the client. The last two commands require the configured Playwright browser and exercise a private browser fixture. No provider account is used. Customer edition support, actual permissions, callback fields, public TLS and revocation behavior remain sandbox acceptance items.

```sh
npm run verify:wecom
npm run build
npm run test:ui -- e2e/wecom.spec.ts
```
