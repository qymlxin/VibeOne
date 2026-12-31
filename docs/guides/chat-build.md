# Build and verify release downloads

[简体中文](chat-build.zh-CN.md) · [Download and upgrade](downloads.md) · [Desktop](../../clients/desktop/README.md) · [Node operator guide](../../deploy/chat/node-kit/README.md) · [Migration checklist](main-parity.md)

## Milestones and CI

Keep the version unchanged for routine work. The [workflow](../../.github/workflows/chat.yml) checks Rust and Go Hosts, two replicas over HTTPS, unpacked desktop clients and the optional delivery workspace on pull requests, main pushes and manual runs. These test builds upload no distributions. Local builds below support development and acceptance.

After accepting a user-visible milestone, manually increase the stable version in `clients/desktop/package.json` and its adjacent `package-lock.json`, including `packages[""]`. The [version check](../../scripts/desktop-version.mjs) compares against the PR base or the commit preceding the main push. A mismatch, downgrade or missing baseline fails the check. An increase on a push to main enables Linux, macOS and optional delivery kit packaging after all four checks pass. CI retains those artifacts for seven days. Root workspace version changes, manual runs and tags do not trigger packaging. CI never bumps the version, creates tags or publishes a Release.

### Recover an unpublished milestone

For a cancelled runner, rerun the affected job on the same commit. For a packaging bug, send a separate PR with the build fix, its tests and documentation. Keep the desktop version unchanged. After PR checks pass, put `Release-Retry: <full milestone commit>` on a separate final line in the **merge commit** message after a blank line. Replace the placeholder with the 40-character SHA of the original version increase on main. This is an explicit retry of that release.

The gate checks main's first-parent history, rejects an existing version tag and limits the difference from the milestone to the [packaging and verification paths](../../scripts/desktop-version.mjs). For the optional kit, the existing `delivery/scripts/claim-storage.ts` command and `delivery/tests/claim-storage.test.ts` must be modified together if either is repaired. This also permits their recovery guide and design notes. Other delivery code remains excluded. Only a main push with the correct parent can use this path. All four checks run again before all three components are built from the corrected commit. Never mix old artifacts with new ones. The final release tag must point to the corrected commit. An ordinary PR, push with unchanged version or manual workflow run still produces no packages.

## Delivery tools

Only the separate delivery job installs `delivery/package-lock.json`. Check the workflow and deployment tests, the Go service with an isolated PostgreSQL database, the planner, the browser and the plugin lifecycle. For a milestone use the same clean commit for every artifact. Build the [optional kit](../../delivery/README.md) from the module's allowlist. Verify the archive's Git ID, checksums and offline installer before zipping the kit. Keep `VibeOne-delivery-kit.zip` as an optional download. Its companion `.sha256` stays inside CI for the collection step. Its nested source and deployment format numbers remain independent of the desktop release. Never bundle a service, demo data directory or secrets into desktop startup.

## macOS

Use a clean Apple Silicon Mac with Rust, Git, the native build tools, npm and Node.js 22.22.2+ on the 22.x line. Confirm access to the public npm registry for the optional component test. Leave local port 4331 free.

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run desktop:prepare
(cd clients/desktop && npx playwright install chromium)
npm run desktop:personal
(cd clients/desktop/dist && shasum -a 256 -c VibeOne-personal-mac.zip.sha256 && shasum -a 256 -c VibeOne-manual-mac.zip.sha256)
node clients/desktop/verify-tools.mjs --packaged
node clients/desktop/verify-workbench.mjs --packaged --release-host
node clients/desktop/verify-workbench.mjs --packaged --manual-zip
npm --prefix clients/desktop run verify:personal -- --install
npm run package:mac
```

The two ZIPs are internal build inputs. `VibeOne-personal-mac.zip` contains the [main app](personal-desktop.md), Rust Host, web client, worker, official Codex SDK and optional installer. A temporary home isolates checks for signatures, component inventory, permissions, detection, connection, draft recovery, restart and port conflicts. The `--install` option installs and removes the locked Claude SDK without sending model input. Omit it to skip that component download. These apps lack Developer ID signing and Apple notarization.

`VibeOne-manual-mac.zip` supplies one independent client for all three [connection tools](../../clients/desktop/distribution/README.md). Connecting to a running service starts no Rust service. Local web access supports [temporary desktop storage](../design/chat/personal-launch.md) or [explicit retention](../design/chat/personal-retain.md).

Use a fresh output path. The default image is `dist/macos/VibeOne-macOS-arm64.dmg`. Override both paths with `npm run package:mac -- --input clients/desktop/dist --output /path/to/new-directory`. The builder checks the ZIPs against their digests, copies the tested clients and shares identical framework data on APFS. It remounts the image read-only to verify contents, executable permissions, architectures, identities, versions and signatures. Only the image and its internal checksum enter collection.

## Linux and native Unix verification

Use a clean checkout on the target Mac or Linux machine with Node.js 22.18+, npm, Go, Rust with the WebAssembly target and the native build tools.

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run package:chat
```

Use the new directory under `dist/chat`, or select a new path with `npm run package:chat -- --output /path/to/new-directory`. The build checks files, executable permissions and catalogs. It extracts the archive and runs its Rust Host with disposable data to check health and web contents before exiting. Linux x64 produces `VibeOne-Linux-x64.tar.gz`. On a Mac the equivalent command produces a native Darwin test archive. The DMG is the public Mac download.

The [included bilingual guide](../../deploy/chat/unix/README.md) explains local, server, CLI, optional node and candidate plugin directories. The Go service starts with an empty catalog. Build the [intake bridge](../design/chat/intake-bridge.md) separately. Check provenance, redistribution terms, platform support and signing in addition to transfer integrity.

## Collect and publish

After the four checks pass, three packaging jobs upload internal artifacts. The collection job downloads those three IDs into separate directories. Each directory is named `internal-<macos|linux|delivery>-v<version>-<full commit>-<attempt>` and contains only the expected package and its adjacent `.sha256` file. Independent retries on the same commit may have different attempt numbers. Reproduce collection from the same checkout.

```sh
npm run package:release -- --input /path/to/inputs
cd dist/release
sha256sum -c SHA256SUMS
```

On Mac use `shasum -a 256 -c SHA256SUMS`. Extract only the four files from the final `VibeOne-v<version>-<full commit>-<attempt>` artifact. Upload them individually to the draft for that tag. Check each name, digest and size before publishing. Omit the outer CI ZIP and internal digests. Preserve prior tags and download URLs. See the [distribution design](../design/chat/distribution.md).

## Bilingual release notes

Use [0.5.1](https://github.com/qymlxin/VibeOne/releases/tag/v0.5.1) as a layout example. Use the tag for the title. Start the body with the product and version, the primary platform links and a jump to English. Write complete **中文** and **English** sections. Group actual changes under features, improvements and fixes. Include the same download table, prerequisites, upgrade and signing notes, verification and versioned guides in each language. Explain which tools are optional. Finish with the comparison and successful build.

Give each asset a short label with the platform, architecture, purpose in both languages and file type. Check links and both layouts signed out. When correcting release text, preserve the tag, binary contents, asset IDs, filenames and URLs. Avoid describing changes that only exist on the development branch.
