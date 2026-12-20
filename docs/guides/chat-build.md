# Native preview packages

[简体中文](chat-build.zh-CN.md) · [Host v1](../design/chat/host-v1.md) · [Desktop](../../clients/desktop/README.md)

With a prepared macOS desktop toolchain, run `npm run desktop:personal` at the root to build the [combined preview](../design/chat/personal-launch.md). Extract the entire ZIP and run Start.command. Keep the terminal open. The standalone Host packages below remain independent.

Build on the target Unix machine with the repository dependencies, Rust including wasm32-unknown-unknown and Go. Run `npm run package:chat` at the root. Output is a fresh directory under dist/chat. The script assembles separate personal and server archives, a small independent tools archive and SHA-256 checksums. It packages a clean Web build with no Apps. No example database or credentials ship. Use the [desktop packaging instructions](../../clients/desktop/README.md) separately.

Extract the personal archive into an empty directory. Run `./vibeone-local init "$HOME/VibeOne-private"` once. Start it with `CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"`. Sign in at [the local origin](http://127.0.0.1:4320) with the private owner.key file. Use the same directory after restarting. Do not put credentials in web. Keep the process running while you close or change clients.

The server archive contains chat-host and web. Configure CHAT_DATABASE_URL, CHAT_CONFIG, CHAT_LISTEN, CHAT_ORIGIN, the referenced secret environment variables and optionally CHAT_WEB before running ./chat-host. See the [server example](../../deploy/chat/README.md). Install the optional execution node separately. The tools archive contains the [terminal access point](../design/chat/cli.md) vibeone-chat, vibeone-history-import and chat-intake. Preview imports before confirmation.

These development archives target internal evaluation. Checksums detect transfer errors. Independent signing, notarization where applicable, redistribution review for all native dependencies, OS support and validation against production data remain separate release work.
