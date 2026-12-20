# Multi-role handoffs and evidence

[Spec Kit](https://github.com/github/spec-kit) structures work into specification, plan, tasks and implementation. [BMad](https://github.com/bmad-code-org/BMAD-METHOD) carries decisions between specialist roles. [Symphony](https://github.com/openai/symphony/blob/main/SPEC.md) separates handing off an issue for review from finishing it. Use those interaction ideas with VibeOne’s two public coding SDKs. Do not install upstream command runners.

## User decision

Single-role execution remains the default. A member may explicitly choose a bounded sequence and one engine for that sequence. Show the number of calls, ordered responsibilities, input, edit scope and cost notice. No engine switching, tool-driven orchestration or self-generated role extension.

- In design, product or engineering can request an interaction outline, then a technical design, then a dependency plan. Role suggestions carry forward. A member checks the designs and validation evidence and may append one revised design and the proposed tasks together. The member [assigns an owner to each task](ownership.md). Review remains separate.

- In development, a developer may choose one eligible coding task, then run implementation, read-only review and test analysis on the same checkout. Each step leaves its own record. Verification advice cannot mark tasks complete.

- At design review, code review or acceptance, a developer or reviewer can request a read-only risk review and a separate test analysis. Neither role can approve.

## State and failure

The initial request freezes requirement revision, author, engine, stage and task. The server selects the roles. At most one run per requirement holds a lease. The next step is queued in the same transaction as a successful result, subject to current permission, revision, dependencies, queue and context limits. Include only bounded role results and the requirement context. Cancellation, interruption, invalid output or changed inputs must stop the sequence and keep all prior evidence. Never automatically replay a write.

## Interaction study

Extend the collaboration dialog with an optional sequence selector. Use an ordered list of roles, visible read/write labels and a single explicit start button. Keep progress in the AI tab, show individual results, next step, failure or stop reason. The adoption dialog shows proposed tasks and editable design fields. Evidence starts blank. Reuse dual themes, narrow layout, focus trap and existing status colors. Check #team before development at 1280, 768, 390 and 320 px, including cancellation and evidence gating.
