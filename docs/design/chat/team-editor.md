# Team review and single-session roles

[简体中文](team-editor.zh-CN.md) · [Protocol and original presets](teams.md) · [Prototype](team-editor.html)

Use an on-demand client module. Only project administrators see the entry in the new conversation sheet and member directory. The main Host owns permission checks and one atomic command. No extension can create identities. Without the preset module users can still pick existing members or create one role.

1. Choose either original team template. Maintain a separate editing buffer per template while the panel stays open. Show the project, team title, numbered rows and named default recipient. Users can change each member's name, responsibility and official engine. Support adding, moving, or removing rows with keyboard controls. Limit 2–8. Mark offline engines as unavailable for immediate execution. Creation never starts a paid turn.
2. Validate byte limits, empty fields and unique names against the project roster on each change. If names collide, offer the existing-member dialog without reusing any selected identity automatically. Display the final order and engines in a second review before a single submission. On conflict or a lost response keep the reviewed data. On success open the empty group.
3. In an existing single-agent conversation, an administrator can create an independent role from the current agent's public description and engine. The name is initially blank. Require a new project-unique name and explicit submission. No hidden context, transcript, provider session, tools or credentials transfer.
4. Exercise default selection, switching templates, name conflict, cancel, confirmation, offline engines, small screens, focus, light and dark, reader isolation and an untouched draft in the prior conversation.
