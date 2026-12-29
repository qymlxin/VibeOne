# 0006 · One VibeOne with optional tools

[简体中文](0006-one-workspace.zh-CN.md) · [Hosts](0004-chat-hosts.md) · [Local startup](0005-personal-first.md) · [Requirements](../design/chat/requirements.md)

## Decision

The product owner clarified that removing editions must keep existing functionality. This replaces the removal decision in ADR 0005. Keep its local startup, data layout, desktop consent, SDK restrictions and milestone checks. Personal, server and manual describe how a process starts or what a download contains. They do not unlock different features.

- Offer the **Requirements** panel in React on the desktop and web. Load its implementation on demand. The packaged desktop uses the existing Rust Host and SQLite, even when its renderer session is temporary. The Go Host stores the same records in PostgreSQL. Both remain usable with an empty external plugin catalog and no installed model. Avoid putting workflow rules, providers, secrets or deployments in the chat kernel.
- Restore the complete delivery tools from the parent of the split, [v0.4.0](https://github.com/qymlxin/VibeOne/tree/v0.4.0), under `delivery/`. Preserve the ticket inbox, design, planning, reviews, operations, gateways, deployers, connectors, examples, permissions, tests and guides. Keep the package locks, previous SQLite compatibility service, Go replicas with PostgreSQL, React client, Rust planner and SDK worker independently installable. Use Go for concurrent services. Running the desktop, web chat or optional chat service must never require, install or start delivery. Preserve database ownership and backups. Never point one service at another service's data.
- Share only explicitly reviewed text. A draft is editable before sending. A reviewed CloudEvents file can cross to the delivery inbox through the existing separate connector. Never auto-send, reuse credentials or grant an approval. The delivery service owns intake deduplication, evidence, human decisions and production authorizations. Check local startup, project isolation, conflicts, reconnection, replay, upgrades and real service integration using disposable data before distribution.

## Project records

Use the existing authenticated v1 project routes. Store opaque UTF-8 text in a project collection. An authorized project user can read. A viewer cannot write. Device grants and worker credentials do not give record access. Catalog plugins have no new SDK grant.

- `GET /v1/projects/{project}/resources/records/{collection}` returns `{items:[{id,revision,updatedAt,value}]}`, most recently updated first, then ascending ID. Time is Unix milliseconds. Empty collections return an empty list.
- `POST /v1/projects/{project}/commands` accepts `{type:"record.save",collection,id,previous,value}`. Require a lowercase ASCII collection matching `[a-z][a-z0-9_-]{0,31}`, a canonical lowercase UUID for the record ID and a nonblank text value of at most 24 KiB without NUL. Create only with `previous:""`. For updates require the current revision UUID. Return the new revision UUID as the command receipt's `id`. Replaying the same key and bytes must yield the original receipt. Reject stale writes or a duplicate create with 409. Fail closed on unexpected fields, invalid identifiers and missing fields. Limit each project to 512 records and 4 MiB of values across collections. Check limits and revisions in the receipt transaction. Report capacity errors without overwriting the draft.
- Apply an additive schema change to new and existing databases. Keep old profiles, settings and records. Archive and restore through the owning panel. Unloading a panel retains data. No automatic synchronization across different Hosts.

## Evidence

A Git inventory identified both service trees, gateways and tests at the release tag. An isolated SQLite trial rejected a stale concurrent revision and left the other project untouched. The optional delivery tree uses its own package root so the personal app retains its current dependency graph. Check the independent build paths and both contract implementations in CI. Only an approved milestone on main can enable distribution.
