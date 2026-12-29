# Build and check native previews

[简体中文](chat-build.zh-CN.md) · [Desktop](../../clients/desktop/README.md) · [Node operator guide](../../deploy/chat/node-kit/README.md) · [Migration checklist](main-parity.md)

## Milestones and CI

Keep the version unchanged for routine work. The [workflow](../../.github/workflows/chat.yml) checks Rust and Go Hosts, two replicas over HTTPS, unpacked desktop clients and the optional delivery workspace on pull requests, main pushes and manual runs. These test builds upload no distributions. Local builds below support development and acceptance.

After accepting a user-visible milestone, manually increase the stable version in `clients/desktop/package.json` and its adjacent `package-lock.json`, including `packages[""]`. The [version check](../../scripts/desktop-version.mjs) compares against the PR base or the commit preceding the main push. A mismatch, downgrade or missing baseline fails the check. Only an increase on a push to main with all four checks successful enables Linux, macOS and optional delivery kit packaging. CI retains those artifacts for seven days. Root workspace version changes, manual runs and tags do not trigger packaging. CI never bumps the version, creates tags or publishes a Release.

## Delivery tools

Only the separate delivery job installs `delivery/package-lock.json`. Check the workflow and deployment tests, the Go service with an isolated PostgreSQL database, the planner, the browser and the plugin lifecycle. For a milestone use the same clean commit for every artifact. Build the [optional kit](../../delivery/README.md) from the module's allowlist. Verify the archive's Git ID, checksums and offline installer before zipping the kit. Publish `VibeOne-delivery-kit.zip` and the companion `.sha256` alongside the main app. Its nested source and deployment format numbers remain independent of the desktop release. Never bundle a service, demo data directory or secrets into desktop startup.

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
```

The [personal app](personal-desktop.md) in **VibeOne-personal-mac.zip** includes a Rust Host, the web client, the local worker, the official Codex SDK and an optional component installer. The test extracts it into a temporary home, checks the ad hoc signature, SDK inventory and isolation, and exercises detection, connection, draft recovery, restart and port conflicts. The `--install` option tests a real installation of the Claude SDK from the locked npm dependency set and removes it. It submits no model input. Omit the flag to skip this download. These applications lack Developer ID signing and Apple notarization.

For a separate browser, extract **VibeOne-manual-mac.zip** and use [Start.command](../design/chat/personal-launch.md). Keep Terminal open and enter the key from `~/VibeOne-personal-v1/owner.key` privately. Use **Start-with-local-data.command** on a private Mac only for [retained local data](../design/chat/personal-retain.md). A normal quit in that mode stops its Host. The [workflow](../../.github/workflows/chat.yml) also archives **VibeOne-workspace-mac.zip** for a separately operated Host with an explicit `CHAT_ORIGIN`.

## Independent Unix packages

Use a clean checkout on the target Mac or Linux machine with Node.js 22.18+, npm, Go, Rust with the WebAssembly target and the native build tools.

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run package:chat
```

Enter the newly printed directory under `dist/chat`. Run `shasum -a 256 -c SHA256SUMS` on macOS or `sha256sum -c SHA256SUMS` on Linux. Extract each archive into a separate empty directory. The five names have a common `vibeone-` prefix and a platform suffix.

| Archive       | Contents and first use                                                                                                                                                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `personal`    | [Rust Host](../design/chat/local-host.md), web client and eight inactive Apps. Run `./vibeone-local init "$HOME/VibeOne-private"` once. Start with `CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"`. Use only `owner.key` to sign in at [the loopback origin](http://127.0.0.1:4320/). |
| `server`      | [Go Host](../design/chat/server-host.md) and an empty App catalog. Set `CHAT_DATABASE_URL`, `CHAT_CONFIG`, `CHAT_LISTEN`, `CHAT_ORIGIN` and referenced secrets. Set `CHAT_WEB` to serve the client or omit it for API-only use. Follow the [deployment example](../../deploy/chat/README.md).             |
| `tools`       | [Rust terminal client](../design/chat/cli.md), [history importer](../design/chat/history-v2.md). Build the optional [Go intake bridge](../design/chat/intake-bridge.md) separately. Test imports on private backup copies.                                                                                                           |
| `apps`        | The [candidate catalog](../design/chat/catalog-kit.md) with the same eight Apps. Review scope, sign and publish independently before enabling this catalog on a server.                                                                                                                                   |
| `node-source` | [Execution node sources](../design/chat/node-kit.md), pinned install manifests and guides. Install separately in a clean environment. Run `node --experimental-strip-types chat/main.ts --doctor` for static checks. Live startup can execute queued tasks and incur charges.                             |

No customer data, access keys or SDK login state ship in these archives. Checksums check transfer integrity. Independently review provenance, dependency redistribution terms, OS support, signing and notarization before distribution.
