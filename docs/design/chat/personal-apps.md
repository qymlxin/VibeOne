# Optional personal tools

[简体中文](personal-apps.zh-CN.md) · [App lifecycle](apps.md) · [Workbench](continuity.md) · [Offline catalog](portable-apps.md)

Workspaces keep a small, trusted control plane. An independent App may provide a notebook, snippet collection, simple table, task board, or usage report. Inspect [Joplin](https://github.com/laurent22/joplin), [Plane](https://github.com/makeplane/plane), [Obsidian Kanban](https://github.com/community-archive/obsidian-kanban) and the Mira sidebar for interaction ideas. No remote sync, invitations, API credentials or shared provider sessions.

## One permission per package

Keep the existing standalone App SDK, local catalog, explicit digest review, atomic candidate replacement and scoped disposal. Add two values to the existing one-element permissions array in Web and the offline publisher. Unknown and combined grants fail validation. Each capability uses the optional workbench.request bridge. The CLI only inspects and stages the catalog.

- **storage.local**. In an active registration only, storage.read returns {revision,value} with nulls if absent. storage.write accepts {expected,value}, with expected equal to the last revision. Use [IndexedDB](https://www.w3.org/TR/IndexedDB-3/) under this origin, keyed by a tuple of project, account and App ID. Compare and replace in a single read-write transaction. A collision or quota error must not erase the other edit or the unsaved buffer. Bound JSON to 512 KiB per App. A null value clears this record. Keep saved data during disable, require a separate explicit erase action. A replaced, disabled or logged-out instance cannot continue invoking the bridge. No access to messages, tools, selection, identities, notifications or drafts through this grant.
- **insights.read**. Only a user-invoked command can request insights.current. The client calls its own Host for a read-only project summary. Check the current registration on both sides of the await and discard stale results. The summary includes status counts, dates, online indicators and SDK token counts. It contains no turn IDs, actor names, metadata from tool requests or provider state. Treat missing usage separately from zero. Never infer a bill, token price or quota. No local persistence and no timer.

The operator chooses which bundles to serve. Installation remains an explicit client decision per project and account. Trusted same-origin JavaScript is not a security sandbox. Review the exact code, serve only approved digests and do not store sensitive material. IndexedDB uses local browser data and may be cleared. Intake, deployments, SDK traffic, credentials, authorization, identity, receipts and queue control do not use these tools. Disabling all Apps leaves normal chat, search, approvals and desktop tools available.

Validate accepted manifests, rejection of extra grants, isolated data, conflicting writers, unavailable storage, explicit deletion, failed update, cleanup, reload and synthetic usage. Check every new surface with separate light, dark and compact prototypes before implementation.
