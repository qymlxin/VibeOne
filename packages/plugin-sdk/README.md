# VibeOne App SDK

[简体中文](README.zh-CN.md) · [App contract](../../docs/design/chat/apps.md) · [Examples](../../examples/chat-plugins) · [Portable packages](../../docs/design/chat/portable-author.md)

Use `npm ci --ignore-scripts` and `npm run build:sdk` at the repository root. The private ESM workspace exposes App 0.1. The browser-safe `@vibeone/plugin-sdk/app` entry provides `defineApp`, `AppRuntime` and TypeScript types. The root entry also contains the Node event utilities and lifecycle primitives.

## Draft commands

A trusted, self-contained App exports its definition as the default. Declare every command in `plugin.json` and request only the capability it needs. For a draft insertion use `composer.write`. The [brief App](../../examples/chat-plugins/brief) is a complete example. The chat Host offers no model transport or message submission capability to Apps.

```sh
npm run build:chat
npm run chat:apps -- --project VO examples/chat-plugins/brief
npm start
```

Review and enable the App in the project. To publish an empty catalog run `npm run chat:apps` and refresh the catalog. Rebuilding the web client also resets the staged catalog. Release resources through `ctx.scope` or a disposer returned by `activate`. The runtime keeps the previous version on activation failure. An enabled module runs in the page, so review its source and dependencies before trusting it.

## Optional Node utilities

`event` creates a CloudEvents 1.0 envelope. `signedRequest` returns a body and headers. `verifyRequest` checks the original bytes and a five-minute time window. Callers supply their own transport, keep keys outside the client, validate source, type, subject and payload, and deduplicate by source and ID. See the [round-trip test](test/events.test.ts). The [excerpt connector](../../tools/chat-intake) is separately installed.

The old delivery-specific exports live in the [v0.4.0 snapshot](https://github.com/qymlxin/VibeOne/tree/v0.4.0/packages/plugin-sdk). Keep existing consumers on that snapshot until they migrate.
