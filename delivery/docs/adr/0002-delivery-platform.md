# 0002 · A web workspace and isolated SDK runners

Accepted for the requirements branch. Replaces [0001](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0001-electron-shell-rust-host.md) for new work. The old desktop put local sessions, terminals and provider adapters inside the trust boundary. An always-on intake endpoint and shared approval ledger need a company-owned service. The official coding SDKs both ship for Node. A single TypeScript contract removes the need to translate SDK protocols in Rust.

## Ownership

1. Ship one instance per company with project-scoped users and credentials. The React web client owns selection, drafts and presentation. The Node server owns validation, access, SQLite transactions and integration configuration. Use a persistent volume with a single writer. Bind to loopback by default, use TLS at an authenticated deployment boundary. A separate demo has no customer credentials or real traffic.

2. Every business mutation checks the actor and expected revision in the same transaction as its evidence, timeline event and pending deliveries. Replaying an inbound event cannot create duplicate work. Cross-project references are invalid. Human roles are independent of AI roles. An SDK result can propose work and can never sign a review or change an environment.

3. A dedicated worker pulls only its project jobs. Keep its OS identity, checkout, SDK API key and network permissions separate from the service and deployment credentials. Use trusted repositories in an isolated runner. One workspace per requirement, one live attempt at a time. Only implementation tasks may edit. Retain limited summaries, changed files, usage and an auditable terminal state. Expired leases stop the workflow. Reconciliation is explicit.

4. Imports are limited to `@openai/codex-sdk` and `@anthropic-ai/claude-agent-sdk` for development. Use published options, streams and abort signals. No ACP, shell transport, custom binary, web control, protocol emulation, session-file parsing or alternate model. The SDK may launch its own official runtime. Git operations manage platform checkouts independently. Intake summarization accepts selected text only. It has no code, approval or operations access.

5. Integrations use authentic vendor events or CloudEvents over HTTP. Preserve an extension point for event consumers with scoped configuration, signatures and delivery records. Do not load untrusted UI scripts, read arbitrary URLs, expose direct SQL or shell commands, or register provider plugins. Production plans require separation of duties. Deployment dispatch requires its own receipt and health evidence.

## Consequences

The release unit becomes a web service and optional workers. Existing desktop data and repositories remain untouched. Use Git revision `2820a8a` for the former desktop, historical tests and its SDK. There is no implicit conversion of old chats into signed requirements. Preserve the brand and reusable packages where compatible. Shared-database multi-company SaaS, high availability, a privileged terminal and automatic production access are outside this deployment model.
