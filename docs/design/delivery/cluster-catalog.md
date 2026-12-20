# Project App catalog

[简体中文](cluster-catalog.zh-CN.md) · [Extension lifecycle](cluster-plugins.md) · [Desktop manifest](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/manifest.ts) · [Generation manager](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/plugin-host/src/manager.rs)

## Publication by an operator

The catalog keeps the desktop App contract and its activation generations. Like [Grafana](https://grafana.com/developers/plugin-tools/reference/plugin-json), metadata comes from `plugin.json`. The operator reviews both files and stages a private, stationary directory on the server. The API cannot upload packages or fetch repositories. Stage reads exactly two regular files through [Go directory handles](https://go.dev/blog/osroot), refusing links, special files, changed files, additional entries and oversized input.

- `plugin.json` up to 32 KiB. Use the short manifest with `id`, `name`, `version`, optional `description` and `author`, `app: "app.mjs"`, `permissions: ["workspace.read"]`, `panels` and optional `commands`. Each contribution is an ID or an object with `id` and `title`. At least one panel is required. IDs are unique across panels and commands. Unknown fields are rejected, including workers, handlers, providers, loops and native tools.
- Optional `config` maps field names to objects with `title`, `type` and `default`. Values are booleans or single-line strings up to 240 characters. These settings are visible to project members. Never store credentials here.
- `app.mjs` up to 1 MiB. [Parse the JavaScript syntax tree](https://pkg.go.dev/github.com/tdewolff/parse/v2/js) without executing it. Require one default export and reject imports and external re-exports. This is a packaging check. Same-origin JavaScript is trusted application code. Review source and built artifacts for external communication, side effects, model access and secrets before approval.

Compute SHA-256 over the original manifest bytes, a zero byte, then the original module bytes. Save this immutable snapshot and move the catalog pointer in one transaction. Recheck the digest before returning a public module by digest. Every staged module remains publicly downloadable, including older copies after uninstall. A digest identifies content and does not authenticate its author.

## Project activation

1. Administrators see staged and installed versions. Ordinary members see only enabled installations in their project and no staged alternatives. The browser privately prepares a candidate before submitting a change.
2. Send `plugin.install`, `plugin.update`, `plugin.configure`, `plugin.enable`, `plugin.disable` or `plugin.uninstall` through the project command endpoint with `id`, current `generation` and an idempotency key. Install and update require the current candidate digest and explicit permissions. Install, update and configure require a settings object. Missing settings use declared defaults. Extra fields and mismatched types fail.
3. The service locks the relevant catalog pointer on install or update and locks the project installation before comparing generations. First install starts at zero and enables the App. An update preserves the enabled state. Each accepted change increments the generation, including uninstall. Uninstall clears settings and the active digest but retains the counter. Stale and concurrent changes conflict. Rejected changes leave the previous generation intact.
4. Installation state, audit and pending events commit together. No settings, source text or raw validation input enter event summaries. The client publishes only its prepared generation and disposes prior registrations through the SDK.

Isolated tests cover malformed manifests, missing approval, stale candidate digests, competing installations, project isolation, failed updates, reinstalls, immutable module integrity and rejected filesystem entries.

## Browser services

A read-only panel can use `workspace.read` to obtain a copied snapshot of the selected requirement ID, stage, revision, task graph and acceptance counts. The two [local examples](../../../examples/cluster-plugins/) use no other permission. The optional [review App](cluster-review-assist.md) declares `["workspace.read","review.assist"]` in this order. It can also request a projection, a review or cancellation using `review.status`, `review.queue` and `review.cancel`. The project policy, member roles and server grant remain authoritative.

The host waits up to eight seconds for module import and five seconds for asynchronous activation. A late completion cannot replace the active generation. Unloading removes contributions immediately and starts cleanup. Re-enabling uses saved project settings. These timers cannot preempt synchronous JavaScript. Use `ctx.scope.add` to register cleanup and `ctx.hooks.on('requirement.changed', ...)` to discard stale work on navigation. The optional `ui.element` and `ui.refresh` use the host's rendering environment.
