# Server conversation Host

[简体中文](server-host.zh-CN.md) · [Host contract](host-v1.md) · [Decision](../../adr/0004-chat-hosts.md)

Preserve the [original project space](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md) and group context boundaries. A Go process runs on each API replica. Use a separate PostgreSQL database for chat. Give replicas identical project configuration and secrets. The service has no delivery, model or plugin runtime dependency. Users may queue work and access history while the external execution node is offline.

Start under a PostgreSQL migration lock. Serialize writers on one project row, including command receipts, session counters, claims and interruption. Distinct projects can progress concurrently. Read sessions and pages from repeatable snapshots. Timestamp and index session activity, paginate transcript sequence numbers, and use an indexed ascending ticket number for queue order. A unique partial index permits at most one live claim per project. A replica may crash after commit, so replay a matching user command by project, actor and key. A node cannot replay a claim to execute it twice.

Generate leases from 32 random bytes. Store only their digests, renew on authenticated heartbeats and use database time. Bind provider context to the project's session, agent and node. A different node cannot inherit that binding. Reset removes only context and keeps the transcript. On lease expiry pause the session and retain visible partial progress. Recover on startup, periodically and before reading or claiming expired work. Do not log request bodies or authentication details. Validate with isolated databases, simultaneous replicas, expired and stale leases, membership checks, invalid requests, static file containment and process restarts. No live model calls.

Set `CHAT_WEB` to the reviewed web build directory to serve the client from the Host. Omit it for API-only operation. The API and health probe remain available and static requests return 404. If a project removes its node credential, hide advertised engines immediately even while the last heartbeat is recent.

## Cross-replica verification

The [workbench tests](../../../scripts/chat-lab.mjs) run two Go processes against one disposable PostgreSQL cluster. A browser reads one replica while a synthetic node and another authenticated client exercise the other. Recheck [dispatch and queue order](operations.md), [single-use approvals](decisions.md), [pairing and revocation](devices.md), [guarded deletion](retention.md) and [Home](overview.md) after schema or policy changes. A [read workload](load.md) measures direct Host access. Deploy the same reviewed settings and static catalog to every replica. Terminate TLS at the [configured gateway](../../../deploy/chat/README.md).
