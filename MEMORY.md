# VibeOne delivery memory

Start at the latest entry below and [design](docs/design/delivery/product.md). Update this pair in every feature commit. Commits use Conventional Commits with ASCII English. Keep credentials, local paths and customer data out.

## Decisions and verified increments
- Baseline 2820a8a. Reviewed Orca, Dimo, Plane, Symphony, Argo, prior operations design and official contracts. Findings in docs/design/delivery/research.md. SDK-only coding, separate intake bot.
- ADR 0002 replaces desktop ADR 0001. Product stages, review rights, deployment receipts and failure cases are designed. UI prototype and verification precede production code.
- UI contract defined for workspace, inbox, reviews, runs, releases and resource views. Check both themes and mobile before promotion.
- Prototype gate passed. Run prototype/delivery/verify.py after building the study. Reuse the layout, concise mobile labels, next-action routing and dialog focus rules.
- Retired the old desktop, ACP dependencies, launch scripts and desktop packaging in this branch. Desktop source and tests remain at 2820a8a. Archived historical docs. Kept lifecycle helpers. npm install, SDK build and prototype build passed.
- Service contract and types cover human rights, frozen proposals, version checks, independent attempts, resources and incident links. Strict TypeScript passed.
- SQLite WAL with scoped counters, migration and optimistic revisions. Four checks passed including rollback on event failure, stale writes and cold restart.
- Strict project configuration separates human roles, channel and runner keys, callbacks and fixed endpoints. Six tests and typecheck passed. npm audit reported zero production findings.
- Added strict command schemas, deduplicated intake, dismissal, restore and atomic source linking. Eight tests passed including duplicate and mixed selection rollback.
- Implemented design, plan and task lifecycle, human reviews, acceptance, optional separate reviewers, cascading reopen and version conflict checks. Eleven tests passed.
- Added explicit engine selection, bounded queue, frozen prompts, structured results, expiry and cancellation handling. Fourteen tests passed. No external runs.
- Pinned Codex SDK 0.179.0 and Claude Agent SDK 0.3.353. Public APIs, restricted tools, step summaries, cancellation and validated role output only. Eighteen tests passed with installed SDK types and synthetic stream fixtures, no paid calls.
- An isolated local Git clone persists per requirement. Opt-in diff sharing uses a private index. Worker heartbeat and cancellation are wired. Twenty-one tests passed, including real local clones and unchanged source staging.
- Extension SDK 0.2 signs CloudEvents and checks timestamped requests. Subscription deliveries are transactional, filtered and retried with stable ids. Twenty-three tests passed, including real loopback HTTP.
- Added fixed HTTP, node_exporter, Kubernetes Deployment, PostgreSQL TLS, Prometheus and Loki checks. No user-supplied URL or SQL. Twenty-five tests passed. PostgreSQL still needs live verification.
- scripts/test-postgres.sh passed with PostgreSQL 16.15 in a private temporary cluster, a trusted test certificate and SCRAM. A valid probe succeeded, invalid credentials returned unknown, and the cluster was removed.
- Release plans bind immutable environments and artifacts. Production uses independent sign-off and authenticated receipts. Dispatch never blind-retries. Rollback reopens work, closure requires fresh health and no open incident. Twenty-nine tests passed including callback races.
- Alertmanager groups alert occurrences by fingerprint and start time. Operators can acknowledge, link, resolve and create one traceable follow-up. Thirty-one tests passed.
- Integrated GitHub Issues, CloudEvents, Feishu WSClient, DingTalk Stream and an independent Ark or Bailian draft bot. Thirty-four tests passed with signed payloads, vendor message fixtures and stubbed draft HTTP. No external credentials used.
- Added member-specific queues, favorites, comments, audit search, detail projections and transactional idempotency keys. Thirty-six tests passed, including redaction of private configuration.
- Wired HTTP API with same-origin browser sessions, project checks, signed raw GitHub payloads, isolated machine credentials and polling workers. Forty tests passed including concurrent requests and session revocation.
- Demo uses normal workflow gates for nine sample stages, plus a blank project. Loopback service and private key file bootstrap are separate. Forty-one tests passed and demo initialization is repeatable.
- Added the access study at #access. Checked the small viewport, password focus and local rejection message before implementing the login surface.
- Promoted dual themes, accessible dialogs, typed labels, session-aware requests and paged queries. Typecheck passed. Full UI verification follows wiring to the server.
- Added typed brief, design, task, submission and review forms. Review returns include affected tasks. Typecheck passed. Browser checks follow assembly.
- Built overview, planning, tasks, human actions, source records and activity. Task controls reflect dependencies and member roles. Typecheck passed.
- Connected role selection, online engines, cancellation, step history and human adoption of suggestions against a fixed revision. Remote content is disabled in Markdown. SDK, runner and queue tests passed locally.
- Added paged selectors, check history, incident reporting, linking, resolution and a single traceable follow-up intake. Typecheck and focused service tests passed.
- Wired target previews, independent approval, explicit dispatch, manual non-production receipts, health gates, rollback and release history. Release service tests passed.
- Connected paged requirement filters, favorites, the eight-step rail and six detail tabs to the project API. Typecheck, workflow and projection tests passed.
- Inbox supports batch selection, linking, draft review, dismissal and restoration. Drafting shows exactly which texts go to the configured provider. Intake and channel tests passed.
- The session shell, project switching, reviews, execution, releases, integration status and audit search are wired. Built production assets and scanned 105 browser layout combinations after a 320 px fix. Accessibility audit identified contrast, heading and naming improvements.
- Adjusted text contrast, names, heading hierarchy and keyboard scrolling. Browser axe scans reported no violations in 14 desktop states per theme.
- Chrome exercised merging, design revision, task dependencies, code return, acceptance, non-production dispatch, a real local probe, incident blocking, follow-up and rollback on isolated services. Both paths passed.
- Verified login, sign-out, viewer restrictions, version conflicts, SDK queue cancellation and explicit draft adoption in Chrome. Test workers supply local responses only.
- All nine Chrome scenarios pass, with keyboard history and theme switching, 105 page-width combinations and 32 axe checks. The tests start two isolated servers and clean up their databases.
- Studied Spec Kit, BMad and Symphony and designed opt-in role sequences with fixed permissions, review evidence and transactional handoffs. Prototype validation is next.
- Prototype #team passed at four widths with both themes, keyboard focus, cancellation and required evidence. Verified the ordered role preview visually.
- Added opt-in design, implementation and inspection sequences. Each step uses one chosen engine and a fresh lease. Cancellation, failure, scope drift and revocation stop handoff. Eleven focused tests passed.
- Added a single revision-checked command to save a proposal, link its originating run, append tasks and preserve dependencies. Subscriptions can also filter proposal, design and review events. Focused workflow and plugin tests passed.
- Enabled explicit sequence selection, progress, stopping and paired adoption. A live browser test drove the full three-step design handoff with local responses. Pre-filled AI verification suggestions are separate from actual evidence.
- Designed enterprise sign-in with a single issuer, preassigned subjects, browser-bound code flow and isolated local sessions. The next gate is the access study.
- The #enterprise study passed desktop keyboard navigation, error recovery, access-path switching and a 320 px dark layout inspection.
- Optional enterprise login uses openid-client, single-use browser-bound code flow, checked ID token signatures and exact preassigned subjects. Local issuer responses passed including expiry, wrong state, nonce, subject and replay.
- Kept private-key and enterprise access separate. Chrome verified the provider redirect, signed local issuer, return to the audit page and local session revocation. All five access tests passed.
