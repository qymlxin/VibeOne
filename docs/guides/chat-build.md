# Build and check native previews

[简体中文](chat-build.zh-CN.md) · [Desktop](../../clients/desktop/README.md) · [Node operator guide](../../deploy/chat/node-kit/README.md) · [Migration checklist](main-parity.md)

## macOS

On a prepared Mac with the root dependencies and Rust `wasm32-unknown-unknown` installed, use `npm run desktop:prepare` once and `npm run desktop:personal` for each build. Validate the ZIP before extracting the entire folder.

```sh
(cd clients/desktop/dist && shasum -a 256 -c VibeOne-personal-mac.zip.sha256)
node clients/desktop/verify-tools.mjs --packaged
node clients/desktop/verify-workbench.mjs --packaged --release-host
node clients/desktop/verify-workbench.mjs --packaged --personal-zip
```

Choose **Start.command** for an isolated chat window with persistent Rust history. Keep Terminal open. Open the private file at `~/VibeOne-personal-v1/owner.key` locally to sign in. For [retained local data](../design/chat/personal-retain.md), use **Start-with-local-data.command** on a private Mac only. The latter stops its Host on a normal desktop quit. The workspace-only ZIP from [CI](../../.github/workflows/chat.yml) expects a separate Host and an explicit `CHAT_ORIGIN`.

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
| `tools`       | [Rust terminal client](../design/chat/cli.md), [history importer](../design/chat/history-v2.md) and [Go intake bridge](../design/chat/intake-bridge.md). Test imports on private backup copies.                                                                                                           |
| `apps`        | The [candidate catalog](../design/chat/catalog-kit.md) with the same eight Apps. Review scope, sign and publish independently before enabling this catalog on a server.                                                                                                                                   |
| `node-source` | [Execution node sources](../design/chat/node-kit.md), pinned install manifests and guides. Install separately in a clean environment. Run `node --experimental-strip-types chat/main.ts --doctor` for static checks. Live startup can execute queued tasks and incur charges.                             |

No customer data, access keys or SDK login state ship in these archives. Checksums check transfer integrity. Independently review provenance, dependency redistribution terms, OS support, signing and notarization before distribution.
