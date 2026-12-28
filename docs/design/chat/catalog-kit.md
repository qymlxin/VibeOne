# Personal starter catalog and operator package

[简体中文](catalog-kit.zh-CN.md) · [Shelf design](app-shelf.md) · [Shelf prototype](app-shelf.html) · [Offline approval](portable-apps.md) · [Chat builds](../../guides/chat-build.md)

The bare web build, Go server and container start with an empty App catalog. A personal preview can display repository Apps from the existing [shelf](app-shelf.html) out of the box. Only stage reviewed sources into a private copy of the web build. Never write the distribution catalog to a live Host, the original build or a project. Run the CLI syntax checks in development CI. The default distributed Rust client remains free of the optional language parser.

| Source                | Grant          | Use                                                  |
| --------------------- | -------------- | ---------------------------------------------------- |
| brief, references     | composer.write | Start a draft or insert a local excerpt after review |
| excerpt               | selection.read | Create a local intake file from reviewed text        |
| notify                | activity.read  | Explicit background-tab reminders                    |
| board, journal        | storage.local  | Browser-local records                                |
| insights, diagnostics | insights.read  | Aggregate usage and reduced diagnostic report        |

The personal macOS zip and personal Unix archive include this all-project catalog in their copied web root. Each module is off until the local user approves it for that account and project. Unchanged approvals can be restored on the same browser profile. Desktop notification and download restrictions still apply. The package does not grant operating-system permissions, portable account access or a coding transport. The server archive and generic desktop client can be deployed without any App. No SDK process or key is bundled.

The release process produces a separate **unsigned** catalog archive for review. It contains a standalone directory with the manifest and exactly its hash-named modules. The operator must vet the code and all-project scope, arrange their own release signature and independent trust policy and follow [offline publication](portable-apps.md). Do not treat an archive checksum as proof of authorship. For one project, rebuild with an explicit project scope, review and sign that exact catalog instead.

Before writing an archive, check the source web root for a genuinely empty catalog and an ordinary App directory, stage an explicit ordered list of eight sources, validate IDs and individual permissions, and recompute all module digests. Abort on unknown entries, missing bytes, mismatch or unexpected files. Do not automatically include new directories. A clean-room rehearsal built the eight modules into two temporary roots and obtained identical metadata and SHA-256 values. Verify checksums, inspect the actual packaged files, and test a fresh user with no active plugins, activation, disable, and unchanged empty server and generic builds.
