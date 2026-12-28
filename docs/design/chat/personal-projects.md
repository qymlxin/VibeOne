# Personal project management

[简体中文](personal-projects.zh-CN.md) · [Interactive study](personal-projects.html) · [Personal app](personal-quickstart.md) · [Manual launch](personal-launch.md) · [Project spaces before migration](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md)

## Scope and references

The original project switcher preserves conversation and agent identities. Keep its stable IDs and reversible archive. Adopt the separate active and archived views in [GitLab project navigation](https://docs.gitlab.com/user/project/working_with_projects/), and the explicit reactivation step in [GitHub archive management](https://docs.github.com/en/repositories/archiving-a-github-repository/archiving-repositories). Like [code-server workspace selection](https://github.com/coder/code-server/blob/main/docs/FAQ.md), require a separate explicit choice of working directories. Project registration grants no filesystem access.

Only the owner of a Unix personal Host opened via `vibeone-local serve DIR` or the [desktop mode](desktop-grants.md) can create, rename, archive or restore a project. VO remains the original immutable default. A configuration supplied in environment variables does not opt in, even with matching names. Keep team membership in operator configuration. No device or plugin authority, outbound connection, public link, provider credentials, SDK launch or additional native privilege.

## Screens

The project switcher opens **管理个人项目**. Show the default workspace as fixed and use a separate list for archived projects. A short form creates an empty project. Show the generated project ID and the private execution node key filename. Never return key contents. Explain how to configure a separate node. No folder or model account is attached automatically.

Allow inline renaming, explicit archive confirmation, restore, refresh and error recovery. Warn that archiving disconnects paired devices. Busy projects must first finish or cancel pending and running work. Use the existing modal, keyboard navigation, visible focus, return focus on dismissal, a single scroll area and wrapping labels at 320 px in both themes. Keep the switcher mounted behind the sheet without drawing it twice. No edits to the shared brand.

Refresh the authenticated profile without reconnecting. Open the new or restored project. After archiving the current project, switch to VO. A rename keeps the current conversation. Keep draft maps, query scope, desktop workspace identity and plugin registration keyed by project ID. Revalidate after external changes. A failed profile refresh must be retryable without resubmitting a successful write.

## Protocol and storage

- Only an authorized personal profile gains `personalProjects: true` in `GET /v1/me`. Append active managed projects as admin memberships. Retain the original response for every explicit configuration and Go Host.
- `GET /v1/personal/projects` lists managed records as `{projects:[{id,name,archived,revision}]}`. Exclude VO. Require primary Bearer authorization. No query or body.
- POST to the same address requires the exact Host Origin, JSON and a UUID Idempotency-Key. Send `{action:"create",name}`, `{action:"rename",id,revision,name}`, `{action:"archive",id,revision}` or `{action:"restore",id,revision}`. Return `{id}`. A repeated key replays the result only for the identical input. Conflicting names, stale revisions, running or queued work return 409. Names are trimmed, 1–120 Unicode characters, unique after lowercasing across active and archived projects and VO, without control characters.
- Generate `P` plus 32 lowercase hexadecimal digits. Store identity, owner, name, archive flag, revision starting at 1 and a project-specific node credential digest in `vo_personal_projects`. Also create the project's fixed steward. Keep project receipts separate. Use [SQLite immediate transactions](https://www.sqlite.org/lang_transaction.html) for permission checks, reads and writes so a concurrent archive cannot slip between authorization and execution.
- Write one random node credential per project as `node.<id>.key` through the verified owner directory using [directory-relative open](https://docs.rs/rustix/latest/rustix/fs/fn.openat.html), exclusive creation, no symlink following, mode 0600, single link and synchronization. Only the current owner may control the 0700 directory. Preserve `owner.key`, `node.key` and `host.json`. File creation precedes the database commit. A crash can leave an unused key file. No registration or access is derived from a filename alone.
- Archive leaves sessions, member context, history and node key intact. Remove device grants and transient node presence. Reject archived project access from all routes. Restore does not grant new access to a previously paired device or start a runner.

## Verification

Run isolated temporary personal directories and synthetic browser accounts. Cover permission and file failures, explicit configuration isolation, duplicate requests, revisions, busy queues, distinct node and project authority, device invalidation, workspace and draft continuity, restart, tiny layouts, dark and light modes and keyboard operation. No real workspace or account is required.
