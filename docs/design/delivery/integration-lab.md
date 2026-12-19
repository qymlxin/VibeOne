# Offline enterprise integration lab

## Contract before connectivity

Use the existing [CloudEvents HTTP binding](https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/http-protocol-binding.md), [CDEvents build profile](builds.md), [GitHub signatures](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) and [Alertmanager webhook v4](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config). Provide Node helpers in the retained plugin SDK for ticket and build envelopes, verifying deployment requests, and correlating receipts. It must never start a subprocess, use a model, follow a URL from a message or conclude success itself. The receiver must check project, environment, source, type, timestamp, action, attempt ID, subject and exact bytes before accepting work. Callers must deduplicate event identities and decide what was actually deployed.

## Executable acceptance exercise

Start an empty throwaway instance and a local partner endpoint on ephemeral loopback ports with one-time, in-memory credentials. Go through real HTTP interfaces, including negative cases. Merge GitHub, [GitLab](gitlab.md), [Jira Cloud](jira.md) and CloudEvents tickets, route human roles, enforce tasks and CI, reject a skipped preview, verify the same build across [preview and simulated production](promotion.md), verify production-style separation of duties, dispatch a signed request, receive its authenticated receipt, check health, exercise incident recovery, confirm delivery and verify a sanitized signed subscription. Close all listeners and remove only the temporary directory. Never load user settings, authenticate to a live provider or invoke deployment software. Display that the pipeline and workloads are simulations.

## Customer handoff

Include an inert reference configuration with secret names and reserved example domains. Export machine-readable request and configuration schemas from runtime validators. Explain custom checks which JSON Schema cannot represent. Verify startup, wire examples, schema output and the full isolated exercise in CI.

## Portable API bundle

Use [Zod input schemas](https://zod.dev/json-schema) for JSON Schema 2020-12 and embed them in [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html). Include user bearer requests, partner webhooks, metrics and health. Omit private browser sessions and worker leases. Make external inputs precise and describe summary responses. Secret names in the configuration schema have no default values. Export to a fresh local directory without reading a project, starting a listener or making network calls. Check unique operations, authentication per route, parameter coverage, local references and example payloads. Runtime authorization, URL rules, normalization, cross-field validation, idempotency and workflow gates always apply.
