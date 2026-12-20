# Distributed workspace and lightweight client core

[简体中文](cluster-client.zh-CN.md) · [Existing interface](interface.md) · [Requirement flow](product.md)

## Scope

[Orca](https://github.com/stablyai/orca) separates desktop and mobile views from a remote runtime. [Plane](https://github.com/makeplane/plane) distinguishes issue triage from project work. Keep VibeOne requirement IDs, project permissions and independent human decisions. React calls Go replicas over same-origin HTTP. The server owns project access, identities, revisions and approvals. The pilot keeps its separate entry point and data. Expose only connected actions, with no automatic forwarding to legacy services and no model credentials in the client.

## From intake to delivery

1. Before login present the original four-bar mark, a personal key field and submission. The desktop workspace has a roughly 190 px project navigation panel, a 310 px independently scrolling queue and flexible detail. Use Manrope, JetBrains Mono, the original light and dark palettes, thin dividers and blue selection. Offer project switching, requirements, inbox, reviews, releases, audit, theme and logout.
2. Preserve search, filters, paging and selection. Show original messages and sources when converting intake. Present a stage rail below the requirement title. Summarize the description, criteria, owner and sources. Give access to design and implementation, acceptance, release and history. Guide actions for the current stage and explain which role is needed when restricted. Keep manual non-production dispatch, receipt, rollback and observation distinct.
3. Preview ready and waiting work during task edits. Identify cycles before submission. The server checks again. Lock the active form during submission and reuse the idempotency key on retries of the same content. Preserve input after rejection or conflict. Require confirmation of a fresh revision. Tear down project views on logout or project switch. Keep credentials, drafts and authorization out of local storage.
4. On narrow screens use one column and a return path to the queue. Collapse navigation on tablets and open it as a drawer on phones. Keep form controls scrollable with visible focus. Escape returns focus to the trigger on cancellation. Distinguish loading, empty results, retry, read-only and expired sessions. Support keyboard use without reliance on hover or color.

## Client core

Use a [Rust library and the wasm32-unknown-unknown target](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html). Native tests and the browser share pure computation. Each analysis receives numeric indices, task states and dependency edges only, up to 100 tasks with 50 dependencies each. Use fixed capacity with no network, filesystem or background threads. Detect invalid references, self-dependencies, duplicate edges and directed cycles. Count ready, waiting, in-progress and completed tasks. Load the same-origin WebAssembly module with permission to compile WebAssembly. If it fails to load, show a retry and disable actions requiring graph validation while keeping existing content readable. Client results are previews only.

## Verification

Before implementation, exercise a standalone fixture at desktop, tablet, 390 and 320 px in both themes. Check navigation, selection, empty queues, errors, dependency feedback and focus restoration. Cover boundary graphs, repeated computations and recovery natively and in the browser. Verify API interaction, independent decisions and receipts on a temporary project. Deployment requires only static assets and the Go service.

## Plugin generations in the Rust host

Use the [original manager](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/plugin-host/src/manager.rs), [workspace tools](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/workspace-tool-extensions.md) and [companion plugins](https://github.com/qymlxin/VibeOnePlugin) as the lifecycle reference. The project navigation adds the plugin center. A requirement detail supplies a panel slot. Only trusted App code is eligible. The host owns project and session lifetime, SDK Scope cleanup and allowed data. A late plugin activation cannot publish into a different project. No ACP, local shell, background worker or third-party coding transport is implied by App registration.

The single-threaded Rust registry owns the plugin identity, highest attempted generation, optional active generation and optional candidate per instance. A WebAssembly instance is private to each registry. The JavaScript adapter assigns stable, collision-free integers to string identifiers for that lifetime and never reuses them. The limit is 1,024 logical instances per registry. Generations are integers from 1 to 2,147,483,647. Zero denotes no generation.

- `prepare(instance, plugin, generation)` reserves a strictly newer generation and retains the active route. Reject duplicates, stale versions, concurrent preparation for the same instance and changes to the plugin identity.
- The host prepares a fresh SDK Scope. On success `commit(instance, generation)` publishes the exact candidate. On failure `abort(instance, generation)` drops only that candidate. A failed attempt consumes its generation.
- `disable(instance, expectedActive)` requires the currently published generation and invalidates any pending replacement. A disabled instance retains its identity and highest generation. `active` and `highest` read those values synchronously. Stale publication and stale cleanup must fail without changing routes.

Test distinct instances of a plugin, failed replacements, identity changes, duplicate preparation, disabled instances, stale callbacks and registry disposal. Test both the Rust library and the actual browser ABI.
