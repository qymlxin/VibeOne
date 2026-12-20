# Require a verified business response for production

## Evidence and scope

The current HTTP reader treats a successful status as connectivity. A local rehearsal also accepted HTTP 206 and a 200 JSON body reporting `DOWN`. A host or database check alone passed the old independent-check test. Keep existing configurations readable. Require explicit application evidence for production, including generic webhooks, managed runtimes and Kubernetes image delivery.

Compare [Prometheus blackbox_exporter](https://github.com/prometheus/blackbox_exporter/blob/master/CONFIGURATION.md) status and body checks, [Gatus](https://github.com/TwiN/gatus) field conditions and [Spring Boot Actuator health](https://docs.spring.io/spring-boot/api/rest/actuator/health.html). Use [HTTP 200](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.3.1) for complete responses and [RFC 6901](https://www.rfc-editor.org/rfc/rfc6901.html) for a small JSON Pointer subset. Enforce unique member names within each object as recommended by [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259.html#section-4).

## Input and result

- Extend `http` with optional `acceptance`. The absence of a rule continues to mean connectivity. Choose either `json` with a bounded field pointer and an exact string, boolean or integer, or `text` with an exact short public status token. No scripts, regular expressions, extra request headers, query strings, methods or redirects. Allow a single optional trailing line break in a plain text response.

- Use one fixed HTTPS GET, with loopback HTTP allowed for local deployments. Keep URL and token in host configuration. Reject a signal matching the webhook or runtime control path, including common URL aliases. Request uncached output, limit the transfer to seven seconds and 64 KiB of UTF-8, and check protocol status, response time, cache age and matching media type. Distinguish HTTP failure and value mismatch from unknown evidence such as missing fields, duplicated keys, malformed JSON or stale results.

- Store an aggregate proof only for success. Bind it to the resource configuration digest and exact attempt. Never preserve the body, pointer, expected value, token, URL or response headers in the workspace view, audit event, monitor history or delivery snapshot. Keep the reviewed connection plan and host configuration private.

## Migration and release policy

Read legacy instances without changing resource fingerprints or forcing an automatic upgrade. Block a new or revised production environment without an independent checked HTTP resource carrying a response rule. Continue to allow unrelated changes on legacy projects. Let administrators replace an existing HTTP resource under its current ID. Preserve non-production rehearsals, requiring at least a distinct HTTP check for a managed runtime. Inventory and readiness must identify production upgrades before the first dispatch.

Enforce the rule on plans, approvals, dispatch, queued writes, promotion and closure. Validate the full promotion path before starting a new release. Keep past evidence readable. Continue to accept authenticated receipts and independently approved rollback on the original binding. Do not send pending deploy requests with missing business policy. Preserve uncertainty for potentially sent requests and never invent a pipeline acknowledgment. Already active releases require reconciliation before changing configuration.

## UI and verification

Keep the existing HTTP editor under **基础设施**. Add a response selector after authentication. Reveal only the pointer, type and expected value for JSON, or a short value field for text. State that the rule must use public status codes. Mirror these controls in the receiver wizard under the production toggle. Show the chosen response policy beside its target for administrator review. Hide secret values and preserve back, retry, cancel and keyboard behavior.

Distinguish connectivity from business checks in inventory. Reuse the existing warning style for a missing production check. Disable unsafe submission, approval and dispatch while keeping review return and rollback available. The production self-check links to the HTTP editor. Prototype the new controls and blocked action with light and dark keyboard checks at desktop and 320 px before updating the application. Test real local HTTP responses, malformed and stale data, role checks, schedule recovery, guarded release transitions, migration, evidence redaction and plan activation.

## Existing deployments already under observation

The independent review follows [GitHub environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments) and [GitLab deployment approvals](https://docs.gitlab.com/ci/environments/deployment_approvals/). [Argo Rollouts](https://github.com/argoproj/argo-rollouts) runs [analysis after switching traffic](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/#bluegreen-post-promotion-analysis). VibeOne keeps the existing explicit, separately approved rollback for any failed observation.

New production plans declare the HTTP policy at creation. The one-time supplement is exclusively for an earlier production plan under observation, with an authenticated successful deployment receipt, unchanged target and route, no existing rule and no prior supplement. An administrator adds a separate resource under a new ID in the same environment. The original environment, checked IDs, target fingerprint and rollback binding stay unchanged.

A reviewer distinct from both the original applicant and sender compares the proposed check fingerprint with the private host review, records the reason and approves once. Bind this choice to the current requirement revision, deployment attempt and resource digest. Require fresh manual checks of every original resource and the extra HTTP rule after approval and after incident recovery. Keep the extra resource immutable during active observation. A separate approved rollback remains available even if the extra resource becomes unavailable.

The delivery page shows the empty state, membership restriction, read-only target identity and exact fingerprint before confirmation. The archived delivery records the approver, approval time, reason digest, resource revision, attempt and measured proof. The administrator must update the environment’s permanent check list after closure. The supplement does not carry over into future releases.
