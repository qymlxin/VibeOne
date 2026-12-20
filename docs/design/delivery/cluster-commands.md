# Commands in the Go delivery service

[简体中文](cluster-commands.zh-CN.md) · [Workflow](product.md) · [ADR 0002](../../adr/0002-delivery-platform.md)

## Write boundary

The distributed profile replaces the Node process and SQLite writer in ADR 0002 for the commands below. The API authenticates a member, resolves the project and starts one PostgreSQL transaction. The command, replay record, audit event and outbound event commit together. A failed check rolls all of them back. Keep caller text and credentials out of event summaries. The browser can preview a plan but has no authority to approve it.

[Looplab FSM](https://github.com/looplab/fsm) describes transitions by source, event and destination. Keep those checks in Go beside the role, evidence and target rules. Use the caller's [pgx transaction](https://github.com/jackc/pgx/blob/master/tx.go) throughout. Under [Read Committed](https://www.postgresql.org/docs/16/transaction-iso.html#XACT-READ-COMMITTED), acquire the project requirement with `FOR UPDATE` and compare its locked version with the request. Acquire multiple inbox rows in [consistent ID order](https://www.postgresql.org/docs/16/explicit-locking.html#LOCKING-DEADLOCKS). An exclusive constraint on an active manual environment also protects approvals of different requirements racing across replicas. Comments append independently of the requirement revision.

## Commands and gates

Use `POST /api/projects/:project/commands`, an `Idempotency-Key` and the supported fields from [commands.ts](../../../packages/contracts/commands.ts). Mutations of an existing requirement carry its ID and version. Reject unknown commands, extra fields, unavailable policies and unsupported persisted records. A version conflict returns 409 and requires a refresh.

| Step | Who and what |
| --- | --- |
| Intake and definition | A working member may add an inbox item or comment. Product creates a requirement from zero to 30 distinct pending items and confirms scope, eligible owner and measurable criteria. A competing conversion cannot reuse a linked item. |
| Design and plan | Product or development saves solution, validation and risks, and plans at most 100 tasks with eligible owners. Validate every dependency and cycle. Submit a frozen copy of the plan. A return requires a new design revision. |
| Development | Eligible members advance ready tasks with individual completion evidence. Only a developer can submit changes for review after all tasks are complete and change evidence is attached. |
| Independent decisions | Reviewers record reasons against the submission. Exclude the submitter and the design author or task finishers as appropriate, including administrators. For acceptance the latest check on every criterion must pass on the current submission. Returning code or tests reopens selected tasks and their dependants, preserving prior evidence in the decision. |
| Manual verification | A developer or operator proposes different artifact and fallback references for the fixed non-production environment `manual`. A separate reviewer decides. An operator records dispatch, matches the latest waiting attempt and supplies receipt evidence. Close only after successful deployment and separate observation evidence. Rollback needs its own request, approval, dispatch and receipt. A successful rollback returns work to development. |

This profile runs no production deployments or SDK actions. Manual dispatch only records a human action. It does not assert an automated health check. Keep projects requiring production credentials, prototype enforcement, CI checks, open incidents or other unavailable gates on their existing service until those gates are supported.

## Verification

Exercise the command state machine with table-driven tests. Use an isolated PostgreSQL database to race conversions, decisions and environment reservations, validate project boundaries and prove transaction rollback. Expose no runtime database or deployment controls through the test fixtures.
