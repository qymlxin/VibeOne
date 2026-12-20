# Choose what the draft service can read

[中文](draft-excerpts.zh-CN.md) · [Initial draft design](intake-drafts.md) · [Service boundary](../../adr/0002-delivery-platform.md)

A support message can mix a real requirement with a telephone number or an access log. Triage needs enough context from several messages to ask for a draft. A person must be able to limit the outgoing copy while retaining each local source and its original position. A fixed omission marker records a gap. This is a manual selection aid. It cannot detect sensitive material or guarantee anonymity.

## Evidence and constraints

[Microsoft Presidio](https://microsoft.github.io/presidio/anonymizer/) applies operators at text offsets. Use explicit approved spans without an extractor or additional service. The [HTML selection rules](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#textFieldSelection) expose code unit offsets on a control’s API value. A [textarea](https://html.spec.whatwg.org/multipage/form-elements.html#the-textarea-element) normalizes line breaks. Map its selection back to the unchanged source before preview. Keep the existing [Bailian](https://help.aliyun.com/zh/model-studio/qwen-api-reference/) and [Ark](https://api.volcengine.com/api-explorer/?action=ChatCompletions&serviceCode=ark&version=2024-01-01) message formats and enterprise v1 webhook. No dependency, coding channel or new provider permission is involved.

## Review and recovery

Keep the existing inbox and the “核对发送内容” dialog. Pin the service host and the scope warning at the top of the content. Number outgoing copies in source order. Use a quiet blue text action per message. Opening “选择片段” clears consent, shows one read-only local original and moves focus into it. Use native touch selection, mouse or Shift with arrow keys. “仅保留选区” intersects the selection with the current copy. “排除选区” subtracts it. Neither can add back omitted text. “恢复全文” is the explicit reset for one message. A missing or invalid selection leaves the last preview in place and shows a local error. Prevent a blank copy. The picker is never a free text field.

Show the exact outgoing copy with “〔已省略〕” at each removed prefix, internal gap or suffix. Give shortened rows an explicit label. Done returns focus to the row action. Verify all copies before the existing product-only confirmation. Disable submission on edits in progress, stale targets, excessive length, failure, lack of consent or a pending request. Preserve reviewed ranges while their exact intake revisions remain selected in the current inbox. Removing a row or leaving the inbox drops that choice. Never persist it in browser storage. Let original evidence stay visible to local project members as before. The clipping applies only to the draft service. An adopted requirement, local sources and later actions have their own access rules.

A reopened or adopted draft with excerpts shows the exact reviewed copy, its original message number and an independent disclosure for local originals. Leave earlier full-message receipts unchanged. Keep transitions in the current dialog, using the standard focus ring, disabled fieldset, error and loading states. Reflow actions on phones. Verify by keyboard and inspect both themes at 320, 390, 930 and 1440 px before production wiring.

## Canonical input

Extend only the reviewed draft request with an optional `excerpts` object. Its `ranges` has exactly one array per message, including a full span for any intact message. Each has 1–20 strictly ordered, nonempty retained segments `{start,end}` in original UTF-16 units, zero-based, end exclusive. Reject overlaps, touching segments, offsets past the end, split surrogate pairs or CRLF, empty results and whitespace-only retained content. Use the fixed marker only between a gap and retained text. Keep the existing 24,000 per message and 32,000 serialized array limits on the copies. The browser includes `sha256` for the UTF-8 encoding of `JSON.stringify(messages)`. Reconstruct with the same pure function over trusted current source text on the server and check that digest before sending. This check catches preview drift. Permission and request validation remain independent.

An identical completed retry may recover the draft. Reuse with different ranges, order, source versions, user or destination must fail before transport. Store offsets and digest with the local reservation for review, without a second copy of the original. Do not log source or sent text. The enterprise body receives only the protocol format, request UUID and copies. Both clouds receive only the same copies as their JSON input. Missing or invalid excerpt data inside an excerpt request must never trigger a full-text fallback. Preserve clients that intentionally submit the old full-message form.

## Rehearsal

Inspect the server request and the payload at an isolated TLS destination with unique synthetic secrets at the start, middle and end of mixed messages. Verify both cloud payloads through intercepted transports. Include emoji, CRLF, empty, excessive, malformed, reordered, stale, duplicate and revoked cases. Compare private and adopted evidence after restart. Confirm zero provider calls during preview or invalid submissions and no automated workflow actions.
