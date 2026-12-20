# Pin a conversation to an execution directory

[简体中文](session-roots.zh-CN.md) · [Execution node](execution-node.md) · [Local desktop tools](tools.md) · [Host contract](host-v1.md)

## Operator settings

One node still serves a single Host and project. `CHAT_WORKSPACE` remains the required default. To route selected conversations to separate checkouts, set `CHAT_SESSION_ROOTS` to the absolute path of a private UTF-8 JSON file. Each pair contains a conversation UUID and an absolute directory path. Pairs make duplicate assignments detectable before building the lookup table.

```json
[
  ["b310b94f-92a5-4541-b005-34704acda2c0", "/srv/projects/docs"],
  ["8b70bf67-747a-4113-a128-6dfc1bbabadb", "/srv/projects/api"]
]
```

- Use a dedicated account on Unix. Keep this regular file outside all checkouts and `CHAT_STATE`, owned by the node account and readable only by that account (mode 0600). Reject links, multiple hard links, files over 64 KiB, invalid entries, duplicate IDs and more than 32 assignments.
- Use independent reviewed directories. Reject aliases, duplicate or nested roots, overlap with private state, sensitive paths and unsafe checkout contents. The existing `CHAT_EDIT` policy applies to all roots. It defaults to read-only. The mapping cannot grant tools, credentials, extra directories or providers.
- Configure a new conversation before its first execution. Stop the node, update the file, run `node --experimental-strip-types apps/runner/chat/main.ts --check`, then restart. Checks use no model calls. Desktop folder selection, messages and Apps never select SDK directories. Changing a desktop root only changes its local tools.

## Stable execution

Resolve the UUID on the node. Only an unassigned conversation may use the default. Validate the file at startup and check for replacement or changes before execution. Check the selected checkout again for each turn. Keep [Codex workingDirectory and resumeThread](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) and [Claude cwd and resume](https://code.claude.com/docs/en/agent-sdk/sessions) bound to that same directory. The process still needs OS-level isolation. Filesystem checks cannot sandbox hostile programs or prevent all simultaneous edits.

Store a private fingerprint of the canonical path, device and inode per Host, project, node and conversation in `CHAT_STATE`. Every agent in a conversation uses that binding, including after a context reset. Keep the existing separate agent, engine, edit policy and SDK context checks. Validate a legacy context against the existing private index before recording its first directory binding. Back up the private state with the original checkouts. A new checkout or a different directory requires a new conversation.

Reject invalid settings at startup. A missing or changed operator file or unsafe tree blocks execution. An incompatible binding or unresolvable continuation returns `context_error`. Never silently substitute a checkout or start another SDK session. No Host, UI, plugin or SDK contract changes. Only the selected directory is supplied to the SDK. Keep mappings and private records out of the environment passed to providers and out of Host diagnostics.

Verify offline using disposable directories and injected SDK boundaries. Cover default routing, distinct Codex and Claude roots, shared conversation membership, restarts, unassigned agents, resets, tampered settings, removed assignments, directory replacement and denied resumes.

### Finding the identifier

[Prototype](session-identity.html). Add a collapsed, keyboard-accessible identifier below the execution queue in conversation details. Let people select the complete value in a wrapping code field in either theme. Omit this area while no conversation is selected. Follow existing history loading and failure states. Project plugins also offer a shortcut to the active reminder settings when the composer is absent. Keep the same command panel and withhold write actions in the read-only view. The prototype was inspected in a 340-pixel dark viewport with keyboard navigation.
