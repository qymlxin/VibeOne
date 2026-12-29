# VibeOne · Local use and server deployment

[简体中文](README.zh-CN.md)

Extract once and choose a directory for your task. Nothing installs dependencies, starts a model or imports data automatically.

## Use this computer

The Rust service in `local/` stores your projects, requirements and conversations in SQLite. Create a private data directory on first use.

```sh
cd local
./vibeone-local init "$HOME/VibeOne-private"
```

Run the following command from `local/` on each start. Before upgrading, stop the previous service and back up the data directory. Reuse an existing data path without initializing it again.

```sh
CHAT_WEB="$PWD/web" ./vibeone-local serve "$HOME/VibeOne-private"
```

Open [VibeOne](http://127.0.0.1:4320/) on this computer and sign in with the key from `~/VibeOne-private/owner.key`. Keep it private. Never use `node.key` in the browser. Press Ctrl+C in the terminal to stop. The eight included plugins start disabled.

## Serve multiple clients

Choose `server/`. Follow the [service guide](https://github.com/qymlxin/VibeOne/blob/main/docs/design/chat/server-host.md) to prepare PostgreSQL, project permissions and HTTPS. Configure `CHAT_DATABASE_URL`, `CHAT_CONFIG`, `CHAT_LISTEN`, `CHAT_ORIGIN` and the secrets named by the policy through your service manager. For browser access, set `CHAT_WEB` to the absolute path of `server/web`. Start `./chat-host` in `server/`. This service uses a separate database and an empty plugin catalog by default.

## Optional directories

- `agent/` contains the AI execution node source and a dependency lock. Follow its `README.md` to install and check it in isolation. AI requests queue until a node runs. Starting it may incur charges.
- `tools/` contains the `vibeone-chat` terminal client and `vibeone-history-import` history importer. Test imports with backup copies first.
- `plugins/apps/` is a candidate catalog. [Review permissions, sign and publish](https://github.com/qymlxin/VibeOne/blob/main/docs/design/chat/catalog-kit.md) before enabling it on a server.
