# Project readiness and installation evidence

Follow [GitLab health checks](https://docs.gitlab.com/administration/monitoring/health_check/) for process endpoints and [Troubleshoot](https://github.com/replicatedhq/troubleshoot) for actionable preflight results. Leave `/healthz` and `/readyz` suitable for load balancers. Project administrators can run a separate non-invasive self-check from integrations. It reads only the selected project, current configuration and recorded signals. It makes no requests to customer infrastructure, SDKs, chat or publishing endpoints.

## Rules

- Distinguish a concrete blocker, an item to verify, a positive signal and an unused option. Report each separately. Never grant an approval, claim provider certification or derive a percentage score. Demo reports carry a persistent sample label. Missing optional services do not prevent private installation.

- Check the public origin, active role coverage, independent review feasibility, prototype policy and project identities. Exclude expired and disabled invitations. Flag built-in example endpoints reserved for documentation. Detect one-person teams where a separate reviewer or production approval is mandatory.

- Distinguish configured sources, live chat links and inbound evidence in the last seven days. Check isolated runner heartbeats and recent successful completions separately. A completed run is evidence from the project, never a live vendor call by this page. Count a draft only after the corresponding success event.

- Compare recent builds to the current CI policy and distinguish signed production targets, active dispatch uncertainty, fresh required manual checks, periodic health and incidents. Reuse the same freshness semantics as operations. Treat deployment exercises, backup and restore tests, business acceptance and licensing review as customer work requiring evidence.

## Reserved hosts in the current configuration

A local check with the catalog’s `https://intake.example/v1/draft` and two internal addresses reported zero examples. The target list omitted the [enterprise draft service](intake-drafts.md) and the [instance identity provider](identity.md). The existing **示例地址** row and `examples` JSON item should count both when configured. Count each configured target separately, even if two services share a hostname. The selected project contributes its own integrations. The public workspace origin and the instance-wide OpenID Connect (OIDC) issuer apply across projects.

Apply the existing host-only rule to the configured URLs. [IANA](https://www.iana.org/domains/reserved) and [RFC 2606](https://www.rfc-editor.org/rfc/rfc2606.html) distinguish documentation and deliberately invalid names from test and loopback names. Check `example`, `example.com`, `example.net`, `example.org`, `invalid` and their subdomains at DNS label boundaries. Exclude paths, model names, fixed cloud services and CI event identifiers. Parse the configured [OIDC issuer](https://openid.net/specs/openid-connect-discovery-1_0.html#ProviderMetadata) locally. Never discover endpoints, contact a supplier, resolve a secret or read a body for this check.

Keep the existing filters, labels, statuses, administrator access, navigation and export schema. At least one match sets this check to `blocked`. Zero matches confirms only the local name check. Exercise the catalog example, issuer paths, shared hosts, lookalikes, project separation, passing and blocked results using the existing report projection. Verify the absence of network calls and sensitive output.

## Interface and export

Add an outlined **交付自检** action beside project setup. Open a dedicated page with a compact project and sample marker, capture time, a short non-certification note, refresh and JSON export. Four status filters show counts. Group rows by identity, intake and AI, delivery and operations. Each has a text badge, observation, next action and a direct in-app destination where possible. Use the existing neutral surfaces and violet accents, wrap long text and stack actions below 600 px. Keep old data visibly stale during refresh or failure and disable export until recovery. Test retry, no matches, narrow screens, both themes, keyboard, reduced motion and permission denial.

Export a versioned, project-scoped snapshot containing only record time, demo flag, known check identifiers, states and bounded aggregate facts. Keep the machine payload free of account IDs, host names, paths, tokens, queries, personal data and customer text. Show the same facts in the UI. Treat exports as internal information.

## Handover with no integration

An unused optional service should describe the missing configuration and the next decision. Never show an empty ratio like 0/0. For example, an absent runner links to development settings, while an offline configured runner keeps its execution link. Enterprise login stays under members. Empty categories link to the corresponding catalog group by a fixed key. Navigation never starts a request, changes configuration or opens an editor automatically. Unknown keys use the normal catalog. Preserve plan drafts, the original snapshot and the distinction between no data, disabled, disabled with historical activity and evidence already verified.
