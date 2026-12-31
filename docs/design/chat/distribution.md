# Choose a VibeOne download by task

[简体中文](distribution.zh-CN.md) · [Download prototype](distribution.html) · [Legacy links](distribution.html?legacy) · [Build](../../guides/chat-build.md) · [One product](../../adr/0006-one-workspace.md)

## Before downloading

Give the Mac app one primary link at the top of the release. Lead with the platform and how to open it. Follow with Linux, delivery tools and checksums. Use keyboard-accessible disclosures for connection modes, permission details and source code. Use GitHub's native Markdown headings, links and details in light and dark themes. On narrow screens each link explains its purpose in reading order. Pin links to the specific version. No account or device detection. Before an artifact is available, link to the existing stable release. Missing, duplicate, corrupt or failed builds stop collection and leave existing downloads in place.

Keep the names, bytes and tags of published files. Use [GitHub asset labels](https://docs.github.com/en/rest/releases/assets#update-a-release-asset) to clarify their purpose. Link directly to the recommended download and group secondary choices by task. The [Orca releases](https://github.com/stablyai/orca/releases) and [Zed download page](https://zed.dev/download) informed the platform-first hierarchy. The prototype's version switch is for demonstration only.

## After extraction

- **Mac** ships `VibeOne-macOS-arm64.dmg`. The [main app](one-desktop.md) manages local, browser and remote access. Keep the existing bundle identity, mark, Rust Host, SQLite, SDKs and per-activation consent. No platform CLI, package manager, separate connection folder or command scripts in the new image. The earlier [0.5.1 files](../../guides/downloads.md) retain the separate Connect folder shown in the original prototype.
- **Linux** ships one `VibeOne-Linux-x64.tar.gz`. Extract once and choose Rust and SQLite in `local/` or Go and PostgreSQL in `server/`. Include the CLI, optional node source and candidate plugins separately. Keep the server catalog empty. Install no dependencies and activate no models. Each directory can be copied independently.
- **Delivery** retains its independent `VibeOne-delivery-kit.zip`, setup instructions, offline examples and internal checksums. Desktop and chat work without it.
- **Integrity** uses one public `SHA256SUMS` with one line per package. GitHub lists the two automatic source archives separately. After component checks, CI gathers three verified files from one commit. Regular pull requests and unchanged versions run tests only. Version increases and publication remain manual.

## Verification

Test both themes, keyboard access, disclosures, long filenames and failure states at 320, 390 and 1080 pixels. Remount the single-app image read-only. Verify its visible entries, architecture, signing, identity, version, file inventory and absence of installers and platform runtimes. Exercise switching, grant revocation, terminal cleanup and isolated profiles. Verify the Linux build and catalogs, delivery revision and shared checksums separately. Use disposable directories without live accounts or model calls.

## Repairing an unpublished milestone

The first 0.5.1 build reached the final image check. [Apple's lipo implementation](https://github.com/apple-oss-distributions/cctools/blob/main/misc/lipo.c) can read every argument after `-verify_arch` as an architecture. Provide the input binary first. Exercise the same command on an actual arm64 executable in the desktop PR checks, then check both signed clients on the final mounted volume. An absent architecture must still fail.

When a packaging fix needs new code, the maintainer may put `Release-Retry: <full milestone commit>` in the main merge message. Require the original version increase on main's first-parent history, an unchanged desktop version, no matching version tag and only packaging, verification or documentation changes. Ordinary commits, manual runs, tags and pull requests cannot activate this path. Run all four checks and rebuild all components together at the new revision. Reuse the unshipped version. Keep every published tag intact. For runner shortages, use the existing job retry with the original revision.

The second run exposed a duplicate restore race in the optional kit. An unpublished build may also include a repair to the existing [volume restore command](../../../delivery/scripts/claim-storage.ts) together with its [regression test](../../../delivery/tests/claim-storage.test.ts). Both must be modifications to existing files. Require the same checks, packaging change, release marker and untagged version. Keep application, Host, SDK, workflow features and other maintenance commands out of this repair. Check the bundled source revision and all archive hashes again.
