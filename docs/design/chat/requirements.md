# A requirement next to the conversation

[简体中文](requirements.zh-CN.md) · [Prototype](requirements.html) · [Dark](requirements.html?dark) · [Empty](requirements.html?empty) · [Loading](requirements.html?loading) · [Error](requirements.html?error) · [Storage contract](../../adr/0006-one-workspace.md)

## Workflow

Place **需求空间** in project navigation on desktop and inside the narrow drawer. Opening it loads a bundled App SDK panel. Use the existing theme, blue action, focus rings and sheet. Keep search, active and archived lists on the left and details on the right. On a narrow screen drill in and return to the list. Keep actions reachable at 320 pixels. Include project name and record visibility. A settings switch hides the tool on this client. Unload on close and abort in-flight reads. A missing module, older Host or failed update leaves chat and other tools available.

Capture a title, source or ticket, goal, priority, stage, acceptance criteria, design and review notes. Add named tasks and mark progress. Search by text, edit, archive and restore. These are planning notes. Production approvals, signed evidence, gateway changes and deployments still require their own permissions. Keep unknown records intact. Show storage errors, offer a retry and preserve input on conflicts. Confirm before discarding an edit. Do not overwrite an unsent draft. A viewer can inspect, without changing data or handing it off.

A reviewed passage can start a new requirement. From a saved requirement, choose a planning, implementation or review prompt and inspect the exact outgoing text. Start the normal agent or group creation flow. Move the text into the new conversation only after its receipt. Model use still requires an explicit send, and every existing [edit grant](personal-write.md) applies. For delivery, inspect the text and create a [CloudEvents excerpt](intake-bridge.md) for separate transfer. Never call a service or approve work from the preview.

## Reviewed handoff

Choose **工单 CSV** for a manual import in the full delivery workspace or **CloudEvents JSON** for the separate Go receiver. Use the same review field for either format. Show only the approved text, source project and event identifier. Add a fixed label before CSV content, escape fields and preserve line breaks. Changing the review invalidates the generated file. Reuse a generated file when retrying. Desktop permits manual copying. Browser downloads require an explicit click. Do not authorize a new network path.

## Extension and checks

Bind the bundled panel to one project and the `requirements` collection. The trusted client supplies narrow read, save and draft actions. Never expose the Host key, execution, local files or approval commands. Do not change third-party plugin privileges. Verify with an empty catalog, both Hosts, native restart, viewer access, scope changes, interrupted saves, synthetic conflicts, unload, retry, themes and keyboard. The previous workspace, [Orca](https://github.com/stablyai/orca), [Plane work items](https://docs.plane.so/core-concepts/issues/overview) and [Vibe Kanban](https://github.com/BloopAI/vibe-kanban) informed the layout and reversible archive. Use VibeOne's own implementation.
