# Go intake and project subscriptions

[简体中文](cluster-integrations.zh-CN.md) · [Delivery decisions](../../adr/0002-delivery-platform.md) · [Plugin SDK](../../../packages/plugin-sdk/src/events.ts)

## Scope and prior art

In distributed mode the Go API persists intake and a separate Go worker delivers outbound project events. Keep the human approval gates from decision 0002. The integration process has no repository, coding SDK, model transport or deployment credentials. The existing React client displays the intake queue. All external text remains untrusted data.

[River](https://github.com/riverqueue/river) illustrates [transactional enqueueing](https://riverqueue.com/docs/transactional-enqueueing). Use the same PostgreSQL transaction for the business change, audit and outgoing message. A rollback removes all three. A separate process may receive the message only after commit. Use [PostgreSQL row skipping](https://www.postgresql.org/docs/16/sql-select.html#SQL-FOR-UPDATE-SHARE) only when distributing queue work. The ordinary intake and audit readers must see committed rows even when other consumers are busy.

## Intake contract

- The API authenticates a project-specific machine credential at `POST /api/hooks/{project}/intake`. Accept one [structured CloudEvent](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/bindings/http-protocol-binding.md) of type `io.vibeone.intake.requested`, with author, text and optional origin and HTTPS URL. Bound the request size and field lengths. Never visit supplied URLs.
- At `POST /api/hooks/{project}/github`, verify the [GitHub webhook signature](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) over the original bytes before parsing. Require the configured repository. Accept opened and reopened issues, ignore pull requests and signed pings, and derive the issue URL from the approved repository and issue number.
- Deduplicate within the project and channel by [CloudEvents source and ID](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md#id) or by repository and issue number. Preserve the original intake ID algorithm. Competing replicas use a unique database key. The first insert creates a pending item and one audit event. Repeat deliveries return the existing ID without overwriting any triage decision. Only a project member can turn the item into a requirement.

## Delivery and recovery

A project can install multiple subscription plugins. Each approved plugin ID has an endpoint, signing secret and a list of allowed event groups from the [catalog](../../../packages/contracts/catalog.ts). Match the exact group before the first dot in each audit type. A single audit event can create an independent row for each matching plugin. The primary key combines project, plugin and event ID. Workers may only claim rows for their configured project and plugin pairs. Persist an endpoint and event policy digest and a minimal event with identifiers, sequence and time. Omit descriptions, names, notes, links and secrets. Configuration changes to the destination or allowed groups fail the existing delivery. Removing a project leaves its work unclaimed until an operator reviews it. Secret rotation at the same URL uses the worker's current secret.

1. Reserve a concurrency slot before claiming one due row in a short `FOR UPDATE SKIP LOCKED` statement. Set a fresh lease token, a 30-second deadline and an attempt count. Release database resources before making the network call.
2. Send the stored bytes over HTTPS. Permit HTTP only to a loopback development listener. Never follow redirects. Use the plugin SDK's `X-VibeOne-Timestamp`, `X-VibeOne-Signature` and stable `Idempotency-Key`. A receiver verifies the timestamp and signature on raw bytes and deduplicates by source and ID. Delivery is at least once and may be out of order.
3. A 2xx response completes the row. Limit requests to 12 seconds. Retry unsuccessful deliveries after 10 seconds, one minute, five minutes and thirty minutes. After five attempts mark the row failed. Store only a status code or a fixed error category.
4. Completion requires the same project, plugin, ID, live lease and token. A stale worker cannot overwrite another attempt. Cancellation stops claims, cancels requests and waits for active workers. An abandoned lease becomes eligible for recovery. A crash after remote acceptance can replay an event.

Use isolated PostgreSQL schemas and loopback receivers to test competing replicas, duplicate, cross-project and multi-plugin events, rollback, redaction, redirects, timeouts, signature compatibility, stale completions, lease recovery, bounded retries, concurrency and shutdown. Live vendor access is outside these tests.
