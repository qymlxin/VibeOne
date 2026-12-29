# Coordinate delivery across requirements

[简体中文](requirement-dependencies.zh-CN.md) · [Delivery workflow](workflow.md) · [Iteration planning](iterations.md) · [Design](../design/delivery/requirement-dependencies.md)

The finance team can build a refund export while another team develops a permission service. The service is the **prerequisite**. The export is the **downstream requirement**. The export team can design, review, implement and test in parallel. Before proposing a release plan, the team needs the permission service to reach **已交付** (`done`).

## Set a prerequisite

1. From **需求池**, open the export requirement. Find **概览 → 交付依赖**. A product member (`product`) or administrator (`admin`) can choose **添加前置**. All project members can read existing relationships. Assigning an owner leaves access permissions unchanged.
2. Search for the permission service by ID or title. Each page shows up to 12 active requirements from this project. Check the owner and stage. Select the service with a click, or focus it and press Enter.
3. Check both titles, IDs and versions. Give a single-line reason of 1–240 characters, such as “The export must enforce store-level access.” Project members can see the reason on both timelines. Keep secrets and customer information out of it.
4. Select **确认添加**. The export now shows **等待前置**, and the service shows **阻塞下游**. Choose either row to open its peer. Select **查看依赖** for the full list, author, timestamp and reason.

Use task dependencies for ordering development inside one requirement. Use **新建跟进** to retain the origin of later work. These links are independent of a delivery prerequisite.

## Track work and decide what to do

Use **需求池 → 依赖** to find active work on either side of an unresolved relationship. Search within that list by ID or title. Each active row counts distinct waiting prerequisites and active downstream requirements. In [迭代计划](iterations.md), **有阻塞** includes **等待前置**. Closing a plan freezes the IDs being awaited. If a prerequisite is replaced, review the closure preview again even if the count stays the same. The incident-based `blocked` count in `io.vibeone.project-flow.v1` keeps its original definition.

| Situation | What the team can do |
| --- | --- |
| Deployment receipt received or observation in progress | Check **发布与运维 → 查看前置**. Wait for verification and final delivery. A receipt alone keeps the downstream plan on hold. |
| The service was [withdrawn](requirement-withdrawal.md) | Review its reason. Restore and deliver it, or explicitly remove the prerequisite from the active export. Restoration alone keeps the wait. |
| The export was withdrawn | The relationship remains visible on both sides. The active pool excludes that downstream item until restoration. Restore the export before changing its prerequisites. |
| Scope changed before release | From the export, choose **查看依赖 → 等待前置 → 解除前置**. Read the original decision, enter a new reason and select **确认解除**. Other prerequisites remain in force. |
| Release already requested or approved | An authorized reviewer can return an unsent plan when appropriate. The product team can edit the relationship again once every earlier plan is rejected and none was dispatched. |
| Any earlier dispatch, failed release or rollback | Continue with receipts, retry, recovery or rollback procedures. These attempts lock edits to the downstream prerequisites. The requirement can still be a prerequisite of other active work. |
| Delivered or removed relationship | Check **查看依赖 → 历史** for **已满足** or **已解除**. Re-adding a previously removed pair creates a separate entry. Delivery preserves prior approvals and task evidence. |

For a cancelled webhook, check the project audit trail and the server’s current permissions. A cancellation label alone cannot prove that the pipeline never received a request.

A requirement can wait for 16 unresolved prerequisites and hold up 16 downstream requirements. A connected group of unresolved links can include 256 distinct requirements. Withdrawn nodes still count. Completed and removed links remain in history. A cycle is rejected even through temporarily withdrawn nodes.

Choose **重新核对** if the work or links have changed. Open the latest record before making another decision. After a lost response, **原样重试** sends the exact original request. Check the latest history because another member could already have made a subsequent change.

## Connect a project client

Authenticate as a member of project `SHOP`. Use the following paths relative to `/api/projects/SHOP`.

| Request | Use |
| --- | --- |
| `GET /queue?kind=requirement&scope=dependencies&q=SHOP-12` | Find active rows and their optional `dependencies.waiting` and `dependencies.blocking` counts. |
| `GET /requirements/SHOP-12` | Read `item.version`, `dependencies.revision`, both link arrays and the history count. Each link carries a current `peer`. |
| `GET /requirements/SHOP-12/dependencies?view=candidates&q=SHOP-8&offset=0` | Select a prerequisite and its version with product or administrator access. |
| `GET /requirements/SHOP-12/dependencies?view=history&offset=0` | Read completed and removed decisions in either direction. Both pages return `items`, `total` and `offset`. |

Send each command to `POST /commands` with a fresh UUID in `Idempotency-Key`. Replace the example identifiers and versions with the latest returned values. Use the relationship revision from the downstream detail, which starts at zero. An addition returns the relationship ID, its version and the downstream requirement ID.

```json
{
  "type": "requirement.dependencyAdd",
  "id": "SHOP-12",
  "version": 7,
  "revision": 0,
  "upstream": {
    "id": "SHOP-8",
    "version": 4
  },
  "reason": "Check permissions before exporting"
}
```

Before removal, fetch the downstream detail again. Use the current `item.version`, `dependencies.revision`, `peer.version` and the exact link ID and version from `dependencies.waiting`. A relationship decision leaves the work versions intact. The relationship revision follows the latest relevant audit sequence and may jump by more than one.

```json
{
  "type": "requirement.dependencyRemove",
  "id": "SHOP-12",
  "version": 7,
  "revision": 1,
  "upstream": {
    "id": "SHOP-8",
    "version": 4
  },
  "relation": {
    "id": "17c18442-dfaa-4521-9840-d6de11713e9b",
    "version": 1
  },
  "reason": "Use the existing local permission service"
}
```

On HTTP 409, read the latest detail and reconsider the change. Reuse a key only for an identical retry. Each successful change records `requirement.dependencyAdd` or `requirement.dependencyRemove` on both timelines with a common link ID. Signed `requirement` subscriptions receive two minimal events without the internal reasons. These commands never send business feedback or start an AI run.
