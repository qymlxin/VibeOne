# VibeOne glossary

- A **Host** owns project access, conversation history, queue and command receipts. The personal Rust process and the Go service implement [one protocol](docs/design/chat/host-v1.md).
- An **access point** displays that state. Closing Electron or the browser leaves the Host running.
- An **agent** is a named project role with a fixed engine. The **steward** is the permanent coordination agent. Each **conversation** has one to eight agents and is visible to all authorized project members. Each **turn** addresses exactly one agent. A session with one agent does not imply user privacy.
- An **execution node** leases a turn and uses a single official SDK in its bound workspace. A **lease** temporarily grants exclusive execution. A **receipt** identifies a committed user command on retry.
- A **chat App** is a reviewed same-origin extension with declared panels and actions. A business service owns its data, permissions and approvals.

## Delivery glossary

- **Project** groups members, work and integrations in one company instance. A **member** is a human identity with one or more project permissions.

- **Intake item** preserves one external message or issue. **Triage** links one or more items to a requirement, or records why they were dismissed.

- An **import batch** contains the historical tickets added to a project inbox in one transaction. Each ticket keeps the declared source system, original key and file line. A historical source grants no return address.

- **Requirement** is the unit of delivery. Its **revision** prevents stale writes. A **design** describes the solution and validation at a specific version. A **review** records a human decision against the proposed work.

- An **iteration** groups project requirements under a goal and dates. A **milestone** is a one-day iteration. **Closure** preserves the outcome and records where unfinished requirements went.
- [**Team workload**](docs/guides/iteration-workload.md) counts unfinished tasks by assignee in one iteration. A **reference count** highlights how many exceed the plan. It grants no permissions and leaves the AI budget unchanged.

- A **prerequisite** is another requirement in the same project that must reach delivery before the **downstream requirement** can propose a release plan. The teams can work in parallel.

- **Withdrawal** preserves a requirement at its current stage and removes it from active work. **Restoration** resumes the same requirement outside all open iterations.

- **Work handover** moves selected requirement or unfinished task responsibilities to an eligible project member. It preserves historical decisions and does not change account permissions.

- **Task** is one dependent piece of work. **Role** describes an assignment. An **agent run** is a single attempt by one SDK in a requirement's **working directory**. The **runner** is the project-authorized process executing it. The role grants no human permission.

- [**Task coverage**](docs/guides/criteria-map.md) counts the distinct acceptance criteria explicitly linked to planned tasks. Test results are recorded separately for each submission.

- [**Reopening a task**](docs/guides/task-rework.md) resets it and its downstream dependants to pending. The **direct selection** contains only the tasks the operator explicitly chose.

- **Release** ties an artifact, target environment and fallback to a requirement. **Receipt** describes what an external pipeline observed. A **probe** checks a registered operational **resource**. An **incident** records impact and recovery.

- A **personal notification** highlights a current responsibility or the latest change by someone else on a followed requirement. A **read receipt** records that one member has seen that reminder in this project.

- **Plugin subscription** delivers selected CloudEvents to an operator-configured service. An **audit event** records an action within its project. See [the previous glossary](https://github.com/qymlxin/VibeOne/blob/2820a8a/GLOSSARY.md) for desktop terminology.
