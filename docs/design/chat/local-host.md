# Local conversation Host

[简体中文](local-host.zh-CN.md) · [Host v1](host-v1.md) · [Architecture](../../adr/0004-chat-hosts.md)

Preserve the [original project agents](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/space.rs) and [durable queue](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/session.rs). A standalone Rust executable serves a private loopback origin and the existing chat application. Browsers and desktop windows can disconnect independently. Local storage contains only chat data. No delivery installation or provider credential is required. Ordinary Hosts allow offline queuing. In [desktop mode](desktop-grants.md) the dedicated app grants an executor access to new messages for a single approved project. Only this launch can connect and send. A new submission without an eligible worker returns HTTP 412.

Use a single-thread Rust runtime, [Axum HTTP](https://docs.rs/axum/latest/axum/serve/fn.serve.html) and a private SQLite file with [WAL](https://www.sqlite.org/wal.html). Every mutation holds one short [immediate transaction](https://www.sqlite.org/lang_transaction.html). Persist its receipt, state and queue changes atomically. Select the earliest eligible head, enforce one live lease per project with a partial unique index and retain a digest of the random lease. On expiry interrupt and pause. Never reissue an expired turn. A context belongs to one project, conversation, agent and stable node instance. A replacement instance cannot inherit it. Explicit reset clears bindings and retains the transcript.

Only serve approved static paths from CHAT_WEB. Verify the origin, Host, project, role and credential class before accessing chat state. Use fresh independent secrets from the environment. Never expose raw credentials, leases or context handles in browser projections, errors or logs. Run integration tests with temporary files and synthetic responses. Check simultaneous submissions, replay, pagination, cancellation, restart, expiry, authorization, filesystem isolation and recovery. No SDK invocation is part of these checks.

## Personal directory

On macOS or Linux, choose a new private directory outside the project checkout and the web root. Run from the repository root. Build the chat web client before using the browser entry point.

```sh
cargo build --locked --manifest-path crates/local-host/Cargo.toml
host=crates/local-host/target/debug/vibeone-local
"$host" init "$HOME/VibeOne-private"
CHAT_WEB="$PWD/apps/web/chat/dist" "$host" serve "$HOME/VibeOne-private"
```

Initialization creates one new directory with mode `0700` and requires its parent to exist. It refuses existing directories, files and links. The personal project is `VO`, with `owner` as its only administrator. The directory contains `host.json`, an independent browser credential in `owner.key` and a separate execution node credential in `node.key`. All three use mode `0600`. No key is printed. Open [the local workspace](http://127.0.0.1:4320/) and use only the contents of `owner.key` for login. Keep `node.key` private for the separately configured execution node. No node starts automatically.

The serve command creates or reopens `chat.sqlite` in that directory. Stop with Ctrl+C. Restarting with the same directory retains conversations and queued turns. Directory mode uses only those local files for configuration, database and authentication. Unexpected identities, missing keys, links and insecure permissions abort startup. `CHAT_WEB` selects static assets and can be omitted for API-only use. `CHAT_LISTEN` sets the loopback listener and `CHAT_ORIGIN` selects the matching external origin. Without arguments, the CLI still uses the explicit `CHAT_CONFIG`, `CHAT_DB` and named environment credentials from Host v1.

Do not place the directory in a repository, a synced folder or any server's static files. Keep the entire directory private. Before using the [optional history importer](history-import.md), stop the Host and back up the destination. Directory mode requires Unix file permissions. Other platforms can use explicit environment configuration with appropriate operating-system access controls.

## Personal projects and read isolation

The initial VO project remains available while the owner creates or archives [additional projects](personal-projects.md) through the authenticated personal endpoint. Each project has a separate queue and node key. The [manual desktop launcher](personal-launch.md) and [personal app](personal-quickstart.md) share the same private history directory and must run separately. Its [retained mode](personal-retain.md) supervises only its own Host process.

The Tokio event loop uses `current_thread`. Keep writes on one SQLite connection. [History lookup](lookup.md), aggregate reads and [Home](overview.md) borrow a single read-only WAL connection asynchronously and run its blocking work away from the event loop. This keeps long reads from monopolizing the writer. There are 64 admission slots for completed GET streams with no remaining body and a separate 32 slots for other requests. These are in-flight limits, not database parallelism or throughput promises. See the [48-reader test](load.md).
