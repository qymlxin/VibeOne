# VibeOne extension SDK 0.2

[简体中文](README.zh-CN.md) · [Project integration guide](../../docs/guides/integration.md) · [Receiver fixture](../../scripts/partner-lab.ts)

Run `npm ci --ignore-scripts` and `npm run build:sdk` from the delivery module root (`delivery/`). This private Node ESM workspace exports `@vibeone/plugin-sdk`. The package only constructs and verifies messages. Consumers own transport, authentication, durable event deduplication and domain actions.

## Ticket and build inputs

```js
import { intakeRequested, buildFinished } from '@vibeone/plugin-sdk'

const ticket = intakeRequested({
  id: 'SUP-458', source: 'urn:example:support',
  subject: 'tickets/458', time: new Date().toISOString()
}, { author: 'Support', text: 'Mask phone numbers in order exports.' })

const report = buildFinished({
  id: 'orders-ci-55', source: 'https://ci.example/orders',
  subject: 'orders-build-55', time: new Date().toISOString()
}, 'pkg:oci/orders@sha256%3A' + 'c'.repeat(64), {
  requirement: 'SHOP-1', revision: 8, commit: '5'.repeat(40),
  checks: [{ name: 'unit', status: 'passed' }, { name: 'smoke', status: 'passed' }]
})
```

Use real event identities, policy values and evidence. POST the serialized objects to `/api/hooks/SHOP/intake` or `/api/hooks/SHOP/builds` as `application/cloudevents+json`. The endpoints require distinct project credentials. Retries reuse the original event, time and ID.

For projects with `quality.requireRunnerTree` enabled, pass `tree` alongside `commit` in the last argument to `buildFinished`. Both must come from the actual build revision. The helper only formats supplied evidence. See [CI instructions](../../docs/guides/integration.md).

With `quality.merge` enabled, include `change` as a numeric GitHub pull request number or GitLab merge request IID and provide the final merged `commit`. Reuse event IDs only for identical retries. See [merge verification](../../docs/design/delivery/merge.md).

## Receive signed events

Configure `subscriptions[].events` from `requirement`, `intake`, `design`, `proposal`, `task`, `review`, `build`, `run`, `release`, `incident`, `probe`, `comment` and `iteration`. Subscriptions receive minimal [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) with event type, subject, time, optional actor ID, sequence and optional requirement ID. Authenticate before decoding and check the permitted source and type before acting.

```js
import { verifyRequest, readDeployment, deploymentReceipt } from '@vibeone/plugin-sdk'

export function notification(raw, headers, subscriptionKey, allowedTypes) {
  if (!verifyRequest(raw, headers['x-vibeone-timestamp'],
    headers['x-vibeone-signature'], subscriptionKey)) throw Error('Invalid signature')
  const event = JSON.parse(raw.toString('utf8'))
  if (event.source !== '/vibeone/projects/SHOP' || !allowedTypes.has(event.type) ||
      event.id !== headers['idempotency-key']) throw Error('Unexpected event')
  return event
}

export function deployment(raw, headers, signingKey) {
  return readDeployment(raw, headers, { project: 'SHOP', environment: 'live', signingKey })
}

export function receiptFor(job, verifiedResult) {
  return deploymentReceipt(job, verifiedResult.success, verifiedResult.evidence)
}
```

Use the raw request Buffer and lowercase Node headers. `X-VibeOne-Signature` is `sha256=` followed by the HMAC-SHA256 hex digest over the decimal timestamp, a dot and the exact body bytes. `X-VibeOne-Timestamp` is Unix time in seconds with a five-minute tolerance. Use distinct random keys of at least 32 characters per receiver. Keep clocks synchronized. Atomically deduplicate by source and ID before handling the event. `signedRequest` and `event` are useful for local tests.

Accept a subscription with HTTP 2xx after durable storage. Failed deliveries retry at 10 s, 1 min, 5 min and 30 min. An administrator may retry a failed subscription if the original destination still matches. Deployments use a separate endpoint and signature key. `readDeployment` verifies project, environment, attempt and artifact semantics. Durably record the attempt before dispatching. POST the verified outcome to `/api/hooks/SHOP/receipts/live` using a distinct receipt key. Ambiguous deployment results require reconciliation.

`Scope` supports reverse-order cleanup. `Registry` checks ownership generations when contributions are replaced. The delivery service does not load external executable plugins or coding provider extensions. [Previous desktop SDK](https://github.com/qymlxin/VibeOne/tree/2820a8a/packages/plugin-sdk).

For [image-bound Kubernetes delivery](../../docs/design/delivery/kubernetes.md), pass a trusted `image` object in the destination with `namespace`, `deployment`, `uid`, `container`, `repository` and `package`. `readDeployment` compares these six fields exactly. A missing, unexpected or changed binding fails even with a valid signature. Keep this configuration independent of incoming events.

For [host and gateway deployments](../../docs/guides/runtimes.md), use the trusted `runtime` binding emitted by the receiver. `readDeployment` checks `kind`, `name`, `scope`, `package` and `profile`. A request cannot carry both `image` and `runtime`. Never derive the binding from the incoming CloudEvent.

### Iteration subscriptions

The `incident` group includes `io.vibeone.incident.log`, `.handover`, `.review`, `.action` and `.followUp`. These events and `io.vibeone.intake.received` from incident follow-ups omit `data.actor`. Personal reminders, response notes, findings, assignments and deadlines stay inside the project.

Only an explicit `iteration` group sends `io.vibeone.iteration.create`, `.update`, `.add`, `.move`, `.receive`, `.capacity` and `.close`. The subject is the iteration UUID. A `.capacity` event signals a change in an advisory task count. It omits the assignee, old and new limits, workload and reason. An add or move identifies one requirement in `data.requirement`. A bulk handoff produces a receive event for the target and a move per unfinished requirement for the source, followed by the source close. The queue can deliver out of order. Use the audit sequence for ordering within the project and deduplicate each event by source and ID. No names, goals, schedule details or reasons are sent. The subscription key cannot read project reports.

## Distributed App extensions

The distributed browser imports the [original App runtime](src/app.ts) through the browser-safe `@vibeone/plugin-sdk/app` entry. It restores `defineApp`, declared panels and commands, hooks, private preparation and generation replacement. The [host design](../../docs/design/delivery/cluster-plugins.md) separates operator-reviewed bundles from web administration. Previous desktop services and coding integrations are outside the browser grant. The 0.3.1 service continues to support event subscriptions independently.
