# Chat Apps

[简体中文](apps.zh-CN.md) · [Workbench](workbench.md) · [App SDK](../../../packages/plugin-sdk/src/app.ts) · [Reviewed intake](intake-bridge.md)

A trusted operator builds the renderer, then stages an explicit allowlist of reviewed local directories. Each contains a self-contained app.mjs with an App 0.1 default export and a plugin.json following the [examples](../../../examples/chat-plugins). No imports or extra transports. After building, replace the catalog without recompiling either Host or the renderer.

```sh
npm run build:chat
npm run chat:apps -- --project VO examples/chat-plugins/brief examples/chat-plugins/excerpt examples/chat-plugins/references examples/chat-plugins/notify
```

Omit --project for all projects. Run with no directories to clear the catalog. The default build stages no apps. The local demonstration stages the examples. This public static catalog controls discovery, not authorization. Do not include secrets. Serve identical assets on all replicas. Use immutable assets with atomic catalog swaps. Each bundle has a SHA-256 path and browser subresource integrity check. Retain older bundles until old tabs retire. An administrator may change the catalog and the user explicitly refreshes it. Removing an entry on refresh disables it. Updating prompts again. Failed activation leaves the active version running in the current tab. Reload restores only the exact approved package for this origin, project and account when storage is available. Rust fences generations. AppRuntime owns declared commands, panels and cleanup.

The sidebar project Apps dialog shows version, purpose, permissions, digest and controls. Errors appear in place. The composer puzzle button offers commands that insert an editable brief with composer.write. An optional panel shows guidance. The [passage action](selection.md) opens a local preview with cropping and explicit confirmation. Only the selected selection.read command gets that excerpt and project ID through snapshot during the call. Clear after return. Never pass the conversation or Host key. No worker, provider, submit or approval capability. Examples require no settings. The [local reference App](references.md) previews selected files and releases references on the chat.commands.closed event. The [reminder App](notify.md) subscribes to session IDs and active flags using activity.read only after explicit activation. Disabling an App removes its affordances. The browser can download JSON. Sandboxed desktop users can copy the reviewed JSON from the result field and save it manually. Verify keyboard focus, narrow layouts and cleanup.

Use only trusted reviewed code. Same-origin JavaScript can access the page beyond the SDK. The permission list describes SDK capabilities and is not a sandbox. Existing delivery App settings, signed subscriptions and authorization remain in the independent delivery system.

## Optional catalog

The [personal catalog](catalog-kit.md) contains eight separately approved Apps. The command above stages a smaller four-App set. The [project shelf](app-shelf.md) lets people review updates, disable a version and manage local records. The [composer menu](composer-apps.md) shows only active commands with draft access.

| Grant | Examples | Scope |
| --- | --- | --- |
| `composer.write` | brief, [references](references.md) | Insert a reviewed draft or replace the active trigger. Explicit file and directory selection only. |
| `selection.read` | [excerpt](selection.md) | Read the confirmed text for one command. Export a [local intake file](intake-bridge.md) for separate review. |
| `activity.read` | [notify](notify.md) | Observe activity while the page stays open and the user has opted in. |
| `storage.local` | [journal](journal.md), [board](task-board.md) | Local plaintext records, scoped by origin, project, account and App. Review retention before using a temporary desktop or shared browser. |
| `insights.read` | [insights](insights.md), [diagnostics](diagnostics.md) | Request bounded aggregates. No full message history or external telemetry. |

[Build](portable-author.md) and [publish](portable-apps.md) reviewed bundles independently. The [desktop App list](../../../clients/desktop/README.md) is a separate build-time allowlist.
