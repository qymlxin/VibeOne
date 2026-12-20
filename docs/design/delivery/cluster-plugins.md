# Small host, independently shipped extensions

[简体中文](cluster-plugins.zh-CN.md) · [Decision](../../adr/0003-distributed-delivery.md)

## Preserve the previous boundaries

The [desktop design](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/plugin-design.md), [original App SDK](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/app.ts), [generation manager](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/plugin-host/src/manager.rs) and [separate tools](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/workspace-tool-extensions.md) put lifecycle and grants in the host. Keep the original AppRuntime and Scope, and reuse the plugin.json shorthand. Retain independent package discovery, review of proposed changes, explicit grants, project settings, activation, replacement and cleanup. Like [Grafana](https://grafana.com/developers/plugin-tools/reference/plugin-json), separate package metadata from activation. Keep the extension slot separate from individual tools as in [Backstage](https://backstage.io/docs/frontend-system/architecture/extensions/).

- The operator publishes a reviewed directory with plugin.json and a self-contained browser ESM to the company catalog. The project administrator reviews metadata and explicitly grants the requested services. The browser never uploads executable code or runs a package manager. The module is as trusted as the application, publicly downloadable and must contain no secrets. Scope limits supported services and cleanup, not arbitrary JavaScript. Never stage an untrusted package.
- React owns presentation, errors, navigation and host services. The original defineApp activation registers declared panels and commands. Rust owns generation selection and stale operation checks on the client. Prepare privately, conditionally persist, publish and dispose in reverse order. A failed preparation leaves the prior generation in service. A project change or logout releases the scope. A new version can be staged without rebuilding React or restarting Go.
- Go owns shared authorization, receipts and external I/O. Subscriptions have independent identifiers, event selection, endpoints and retry state. No terminal, filesystem, desktop browser privileges, credential, operator endpoint or model access is injected into an App. Previous privileged desktop tools need the corresponding device grants and runtime. No ACP or third-party model bridge is restored.

## Plugin center

Reuse the original installed and discovery tabs, search, selectable rows and detail view. Show the name, version, enabled state and actions before the features, grant and configuration fields. Move generation, digest and ID into technical details. Show installation and update only after permission confirmation. Ask before uninstall. Keep disabled packages discoverable. On narrow screens stack list and details. In both themes show explicit empty, busy, failure, focus and retry states. Requirement panels receive a reduced snapshot and commands belong to the owning generation.

## First independent packages

The delivery checklist contributes completion counts, a configurable label and a command that identifies missing evidence. The dependency inspector identifies unfinished prerequisite tasks and estimates which next step unblocks the most work. Each panel and action comes from the installed package. The inspector receives only task IDs, dependency IDs and status alongside the counts. Removing either package leaves task editing, cycle rejection and all approval gates intact. External subscribers are configured separately for each project. Review every new feature for a suitable plugin boundary before adding host code.
