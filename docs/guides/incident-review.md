# Respond to an incident and verify follow-up work

[简体中文](incident-review.zh-CN.md) · [Operations](operations.md) · [Notifications](notifications.md) · [On-call metrics](response-metrics.md) · [Design](../design/delivery/incident-review.md)

## Try it in a fresh example workspace

Open [VO-128 发布与运维](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) and select **处置与复盘** on the recovered batch export incident. The sample uses the standard incident workflow. Expand the response history to compare initial acknowledgment and final handoff. Read the impact and cause. Check the evidence provided by the engineer. Use **调整分工** for a changed owner or deadline, or **验证通过** after independent checks. The [incident list](http://127.0.0.1:4317/#/VO/incidents) also includes a separate unresolved event on VO-121. Existing demo databases are left intact.

## During response

1. A project contributor can report an event. Operators and administrators acknowledge it, link an affected requirement, record impact, mitigations and checks, or hand off an acknowledged event to a different active operator. Each entry records the author and time. A handoff keeps the original acknowledgment. Use **我负责** for the current shift and outstanding corrective actions.

2. Confirm recovery in the original channel. Manual events need the resolution and evidence. Alertmanager requires `send_resolved` and the original occurrence. Active scheduled checks require consecutive healthy samples. Recording a check in the timeline never bypasses these rules. Review and analysis do not replace fresh post-recovery health checks for delivery.

3. A newer version prevents an old form overwriting the event. Keep any notes you need before returning to the latest state. After a connection error, retry unchanged input to reuse its request key. Project members can read the history. Remove personal data and secrets before entering text.

## Ask for read-only advice

For an active linked requirement in development, release or observation, an operator can choose **SRE 只读分析**. SRE stands for site reliability engineering. Check both versions, the engine, cost warning and editable instruction. The worker receives ordinary requirement, release, review and repository context under project policy. Additional incident fields are origin, severity, state, update count and elapsed seconds to acknowledgment and recovery if available. The incident ID, title, details, timeline, raw telemetry and review are excluded from the additional data. Anything you paste into instructions or ordinary project fields can still reach the provider.

Only **提交执行** queues one run using the official Codex SDK or Claude Agent SDK. Requires an available authorized worker. If the event changes before the worker claims it, the run stops. A later change flags the advice for review. Advice never closes an event or writes a review. See [worker acceptance](sdk-acceptance.md).

## After recovery

- **待复盘** shows resolved events with no report. Record user impact, cause status, contributing factors and recovery evidence. Specify an eligible owner and UTC deadline for each action. When no action is needed, give a reason. An investigation must keep at least one action open until the cause is confirmed. Corrections need a reason, preserve earlier reports and may add actions.

- **待整改** shows events with open actions. The owner submits progress. An operator verifies the result, records why work will stop or reopens it. A disabled owner remains in history until an operator reassigns the work. The incident can stay resolved throughout. A single incident supports 32 timeline entries, eight review versions, 12 actions and 16 updates per action. The final revision requires a confirmed cause. The last action history slot is reserved for closure.

- **转为跟进收件** previews one internal copy of the open titles and deadlines, signed as 运维复盘. Check titles carefully. The original event and receipt are linked. Product can group the receipt with other sources to make a requirement. No automatic update or repeated transfer is performed. The ordinary **生成跟进收件** path includes the original incident details and available resolution. They share one receipt slot.

## API and verification

Read `GET /api/projects/{project}/incidents/{id}/review`. Carry `incident.id` and `incident.version` to the project commands endpoint with a unique `Idempotency-Key`. Use `incident.log`, `incident.handover`, `incident.review`, `incident.action` and `incident.followUp` with `content` set to `actions` on the last operation. Queue scopes for `kind=incident` include `active`, `mine`, `awaitingReview`, `corrective`, `resolved` and `all`. For exact payloads use the [contract export](integration.md).

```sh
node --experimental-strip-types --test tests/incident-*.test.ts tests/incidents.test.ts tests/monitor.test.ts
npm run build
npm run test:ui -- e2e/incident-review.spec.ts
```
