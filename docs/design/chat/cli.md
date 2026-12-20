# Terminal access to a personal Host

[简体中文](cli.zh-CN.md) · [Host v1](host-v1.md) · [Earlier CLI](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/cli/src/main.rs)

The standalone Unix Rust client `vibeone-chat` connects to an already running loopback Host. Keep project and conversation discovery, creation, history and live attachment. The Host retains access control, queue and execution state. The client never launches a daemon, runs tools, loads model SDKs or interprets replies as commands. A send can trigger a connected execution node and incur costs. Exiting leaves accepted turns alone.

## Commands

Build from the checkout with `cargo build --locked --manifest-path crates/chat-cli/Cargo.toml`. Use the binary in `crates/chat-cli/target/debug`. Set `CHAT_KEY_FILE` to the absolute path of the personal Host's `owner.key` or another human key. Use a private directory (0700) and an owner-only regular file (0600) without links. Keep credentials out of arguments and shell history. `CHAT_ORIGIN` defaults to `http://127.0.0.1:4320` and accepts only HTTP on a numeric loopback address with an explicit port.

```sh
vibeone-chat projects
vibeone-chat list VO
vibeone-chat new VO steward 'Review the release'
vibeone-chat history VO "$SESSION"
vibeone-chat history VO "$SESSION" 41
vibeone-chat send VO "$SESSION" steward < draft.txt
vibeone-chat attach VO "$SESSION" steward
```

List displays agent IDs and conversation members. For a group use comma-separated agent IDs with `new`. History takes an optional exclusive sequence cursor. Send reads a bounded UTF-8 message from standard input. Both mutations print a UUID before submission. On an uncertain result, rerun the identical command and input with `--retry UUID` before the command. Never retry automatically. A changed payload conflicts.

Attachment shows recent turns and polls for changes. Omit the agent to watch read-only. With an explicit member, use `/send message` to send from an interactive terminal, `/retry` to replay a pending request and `/quit` to leave. Plain text and unknown commands never submit work. Viewers can only read. Output neutralizes terminal control characters and directional formatting.

Use [Hyper's HTTP/1 client](https://hyper.rs/guides/1/client/basic/) over a direct TCP connection with explicit Host and Origin, deadlines and bounded responses. No proxy, redirect handling, credential discovery or protocol fallback. Test with temporary credentials and a disposable Host without an execution node. Check output sanitization, restricted credentials, roles, invalid IDs, duplicate submission, history and interactive attachment.
