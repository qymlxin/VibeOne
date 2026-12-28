# Reviewing a draft from business messages

One optional draft service per project. Product staff review each transmission. Only a person can decide what becomes a requirement. A bot cannot queue code, select an engine, reply, approve, or release. Preserve [ADR 0002](../../adr/0002-delivery-platform.md) and [host approval](connections.md).

[Chatwoot](https://www.chatwoot.com/features/conversation-filters) informed combining channel and state. [Plane](https://docs.plane.so/intake/overview) separates triage from committed scope. [n8n Webhook](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/) and [Dify](https://github.com/langgenius/dify) illustrate independently operated workflows. Use [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html) for a single adapter contract independent of any model protocol.

See [reviewed excerpts](draft-excerpts.md) to limit the transmitted copy of a message. Evidence keeps the local original and the ordered outgoing ranges.

## Service boundary

Add a company HTTPS option beside Ark and Bailian. Show only a fixed canonical endpoint with a path, no credentials, ambiguous escapes, query or fragment. Host operators approve the complete URL and supply a unique [bearer token](https://www.rfc-editor.org/rfc/rfc6750.html). Require trusted DNS, egress policy, no redirects and bounded responses per [OWASP guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html). The browser cannot choose an endpoint in a draft request.

POST a format marker `io.vibeone.intake-draft.v1`, request UUID and array of selected bodies in order. Omit sender, conversation, links and record metadata. Body text itself may contain sensitive information. Limit to 1–30 messages and 32,000 UTF-16 code units for their serialized array. Require HTTP 200 JSON echoing format and ID, with a strict title, description, criteria and questions. Optional source references cover every proposed criterion, each a non-empty list of distinct, in-range message numbers. Reject unexpected fields, commands, mismatched replies, over 45 seconds or above 256 KiB. Never retry automatically.

## Lifecycle

Bind the requester, ordered intake revisions and displayed destination revision to a request ID before transmission. An identical replay can recover a completed draft without another POST. Changed, failed or interrupted operations must not reuse that ID. Exclude secrets, source text, suggestions and provider errors from audit notes. Preserve `items`-only cloud requests for legacy clients without draft recovery.

Only the requester with product rights may reopen an unused draft. Discard clears its output but preserves the reservation and original intake. Require unchanged sources and transactional adoption on requirement creation. Project members may compare the original suggestions and their sources with the final definition, even after edits. Keep the original response out of runs and release exports.

## Layout and checks

Keep the compact inbox, quiet dividers, blue controls and standard dialogs. Offer a same-conversation action for authenticated Feishu and DingTalk messages with an exact project, application, channel and conversation match. Never infer from a display name. Apply the filter with text and state before paging. Preserve selections across search and source changes, collect visible pending messages oldest first up to 30, and allow removing individual entries. Older unverified messages remain searchable by channel and text.

Show target origin, size, numbered messages and an explicit confirmation. Lock duplicate actions in progress. Keep selections on failure. List private drafts as compact rows with status, time and confirmed discard. Put expandable original criteria and numbered message references in the edit form and the requirement source area. External text remains inert. Before integration check both themes, 320–1440 px, keyboard focus, empty and busy states, failed and stale requests, oversize and mixed sources. Repeat with the real API. Exercise transport only against an isolated TLS service.

### Revisiting personal drafts

Open a read-only page of 20 current-user summaries in the same dialog. Reuse the pager and loading and retry states. Show a request as in progress for 60 seconds. After that, mark it as requiring reconciliation. A discard never cancels or replays upstream work. The host may have lost an acknowledgement. Disable resubmission in the current review after failure. If the service changes, reopen the approval with the new destination. Keep earlier private drafts accessible after a service is removed. A newly generated draft can open the editable definition. Its source comparison is collapsed by default and remains available in the requirement after adoption.

### Overlapping notices

On a 320 px screen an earlier success notice can cover the button that reveals all originals. Hide earlier notices while a draft dialog is open. Show discard confirmation in the draft list so it stays readable. Verify while the notice is still present, without waiting for its timer.

## Isolated transport rehearsal

Start a temporary host and a loopback HTTPS receiver with a one-day certificate trusted only by this process. Activate the endpoint through the same reviewed plan and private credential file an operator uses. Collect two synthetic CloudEvents over the application API. Confirm that intake, previews and a stale approval leave the receiver untouched. Exercise a redirect and an unrelated response, then obtain a valid draft. Reopen the database, recover the draft without sending again and adopt it with a changed title. The fixture must reject any sender, origin or source ID leaking into the body. Report only the stage and outcome. Remove the temporary instance and certificates on exit.

### Matching service records

An interrupted or failed request can still incur a charge. A short ID prefix cannot uniquely reconcile it. In each private enterprise row and the opened draft, put a small **企业请求编号** disclosure under the service metadata. On expansion show only the full request UUID as selectable monospaced text. Let the user focus the code by keyboard for manual copying, with no clipboard permissions, navigation or network calls. Keep the business text and decision controls in view. Cloud services never receive this protocol field, so their rows omit the disclosure. Verify keyboard selection, the empty and loading states, narrow wrapping and both themes before integration.
