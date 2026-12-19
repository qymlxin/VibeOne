# Review a draft from business messages

[简体中文](intake-drafts.zh-CN.md) · [Intake channels](integration.md) · [Connection plans](connections.md) · [Design](../design/delivery/intake-drafts.md)

Each project can use one draft service. Choose `enterprise` for a company-operated HTTPS endpoint, `ark` for Volcengine Ark or `bailian` for Alibaba Cloud Model Studio. Manual triage also works with no service. Only a product member or administrator can submit a selection. The service cannot reply to customers, create requirements, start coding, approve work or deploy through this interface.

## Rehearse locally

Use a checkout with dependencies installed. The rehearsal uses [Node’s per-process TLS trust](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlssetdefaultcacertificatescerts) available from 22.19 in the Node 22 line and [OpenSSL `req -addext`](https://docs.openssl.org/3.0/man1/openssl-req/). Choose a new directory for each contract export.

```sh
npm run verify:intake
npm run contracts -- --dir .vibeone/intake-contracts
```

[The rehearsal](../../scripts/intake-lab.ts) starts a throwaway instance and a loopback HTTPS receiver, tests an untrusted certificate, activates an approved destination, then imports two synthetic tickets. Expect `PASS` after redirect rejection, mismatched response rejection, restart, recovery, human editing and adoption with zero coding runs. It removes its temporary instance. No vendor account is used. In `openapi.json`, `webhooks.intakeDraft` describes the outbound service. Implement `IntakeDraftRequest` and `IntakeDraftResponse`. Also enforce the cross-field limits below.

## Prepare a company service

Expose one dedicated, fixed HTTPS POST endpoint on a trusted network. Use a certificate chain trusted by the workspace host. Restrict DNS and outbound network access to approved services. Do not disable TLS checks. Authenticate a separate [bearer token](https://www.rfc-editor.org/rfc/rfc6750.html) per project. Compare it before accepting any body. Generate a random token with at least 32 bytes of entropy and encode as base64url. VibeOne accepts 32 or more characters from `A–Z a–z 0–9 - . _ ~ + /`, optional trailing `=` padding and at most 4,096 characters in total.

Treat `messages` as untrusted business text. Give the service no execution tools, repository access, VibeOne account or platform credentials. Limit body retention, keep payloads and authorization headers out of logs, and agree on permitted data classes and service costs before use. Record the request UUID and outcome for reconciliation. A duplicate UUID with different contents must be rejected.

### Request

VibeOne sends `Authorization: Bearer <service-token>` and `Content-Type: application/json`. Only the ordered bodies and two protocol fields are sent. Names, links or secrets embedded in a body remain visible to the service. Allow 1–30 nonblank messages of at most 24,000 UTF-16 code units each. The serialized array, `JSON.stringify(messages)`, must fit 32,000 code units including brackets, separators and escaping.

```json
{
  "format": "io.vibeone.intake-draft.v1",
  "request": "98a0fdf2-85fc-4cdf-9591-4950fbd5c179",
  "messages": ["A store manager needs a CSV export.", "Include refunds as negative amounts."]
}
```

### Response

Return HTTP 200 with `Content-Type: application/json` and UTF-8 encoding within 45 seconds. Maximum decoded body size is 256 KiB. Echo both `format` and `request`. Redirects, extra fields, tool commands and mismatched responses fail the operation.

```json
{
  "format": "io.vibeone.intake-draft.v1",
  "request": "98a0fdf2-85fc-4cdf-9591-4950fbd5c179",
  "draft": {
    "title": "Store export",
    "description": "Export monthly billing statements.",
    "criteria": ["Only the current store is included.", "Refunds have negative amounts."],
    "questions": ["Should the report include a timezone?"]
  },
  "references": [[1], [1, 2]]
}
```

Use nonblank strings. The single-line title has a limit of 180 UTF-16 code units and the description 12,000. Provide 1–30 single-line criteria up to 2,400 each and 0–15 single-line questions up to 480 each. Use `questions: []` if none. Optional `references` must give one nonempty list per criterion in order. Each number identifies a distinct selected message starting at 1 within that list. The example ties the second suggestion to both originals. These links are supplied by the service and require human review.

## Activate one endpoint

1. In **集成与插件 → 配置接入**, add **需求整理机器人** or replace the installed bot. Choose **企业自有接口** and enter a canonical HTTPS URL such as `https://intake.example/v1/draft`. Use a lowercase host and a nonempty path of letters, digits and `-._~` separated by `/`. Omit the default port, query, fragment, encoded characters, credentials and private identifiers. The URL is visible to administrators. Review and download the connection plan.

2. Follow the [host procedure](connections.md#3-check-and-activate-on-the-host). The first command prints the exact credential reference. Supply only the service token in the named private file under `$D/secrets/`. Use the reviewed host output for the filename. Confirm the full destination and resolve issues. Back up and stop the workspace, then run the second review and use its `approval`.

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- plan --dir "$D" --from "$F"
```

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

3. Restart or recreate the workspace using the new configuration and secret mounts. Confirm `/readyz`. Use only synthetic messages for the first approved test. Planning, activation and incoming messages never call the bot. Readiness counts successful enterprise requests for the configured target over seven days. When changing providers or rotating a credential, replace the connection and retain previous private files for [rollback](connections.md#4-revert-an-activation).

## Triage and review

1. In **收件箱**, filter by channel and text. For new, authenticated Feishu, DingTalk and [WeCom](wecom-intake.md) messages, **同会话** matches the exact project, app, channel and chat. Identically named groups stay separate. Earlier records without verified conversation data remain searchable. This grouping never authorizes a reply.

2. Collect the current page of pending messages, oldest first up to the remaining capacity of 30. Add tickets from other search results. Changing state clears the selection. Inspect **已选** to remove individual messages. Choose **AI 整理**, review the destination origin and all bodies, then explicitly authorize and send. For sensitive data, close and use manual creation instead.

3. Compare suggestions with numbered originals. Review questions, choose the owner and edit the definition. Closing the form preserves the original suggestion in **我的草稿**. Unsaved manual edits are lost. If the sources change, select them again. After creation, project members can use **查看建单草稿** to compare the original with the saved requirement. The bot output is never automatically passed to a coding agent.

4. Check **我的草稿** if the response is lost. A request interrupted for more than 60 seconds shows **待核实**. Before another paid submission, ask the operator to check service records. Expand **企业请求编号** and focus the full ID to select it for copying. The company service receives this ID. Cloud providers do not receive it. Discard clears the stored suggestion and preserves the original messages and the request reservation. It does not cancel remote work or erase backups. Protect the SQLite database and backups as business records, including after a service is removed.

## Workspace API

Paths below are relative to `/api/projects/{project}`. Use project member authentication. The separate service token only goes to the HTTPS receiver.

- Read `GET /workspace` for `draftTarget.origin` and `draftTarget.revision`. Show the destination and selected bodies before calling `POST /draft` with ordered `items` IDs, matching `versions`, the revision in `target` and a fresh UUIDv4 in `request`. The server reserves this ID before sending. A repeat with identical actor, target and unchanged pending records may recover a ready draft without another transmission. The legacy cloud-only `{items}` form has no recovery or replay protection.

- `GET /drafts?offset=0` lists 20 of the current user's unused drafts. `GET /drafts/{request}` returns `draft` and ordered `entries` to the requester with product rights. Once adopted, the project can access that record via `intakeDraft` in `GET /requirements/{id}`.

- Send `POST /commands` with an `Idempotency-Key` per action. To adopt, use `requirement.create` with `draft` set to the request ID, the same ordered `items`, edited `value` and reviewed `questions`. To discard, use `intake.discardDraft` with `id` and the latest `version` from the list. A stale action fails without linking any sources.
