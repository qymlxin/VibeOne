# Personal desktop grants

[简体中文](desktop-grants.zh-CN.md) · [Reviewed design](personal-quickstart.md) · [Prototype](personal-quickstart.html) · [Host protocol](host-v1.md)

## Supervision

Only the bundled Unix child uses `serve DIR --desktop`. Set `CHAT_WEB` to the absolute packaged Web directory and `CHAT_LISTEN` to `127.0.0.1:4331`. Do not supply other `CHAT_*` settings. Require a private personal directory and exclusive access against cooperating personal launches. An ordinary `serve DIR` retains shared access with other ordinary personal processes. Other modes keep their own configuration.

The desktop owns anonymous input and output pipes, including Node's unnamed Unix socket pairs. No terminal, regular file or TCP control. Exchange newline-delimited JSON, one request at a time, up to 1024 bytes per line. The child emits a private ready response only after binding the exact address, checking the Web root and opening the database. Never log, persist or forward either credential to the page or SDK.

| Parent input                                                      | Child output                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------------- |
| Successful start                                                  | `{"type":"ready","owner":"<64 lowercase hex>"}`            |
| `{"action":"enable","project":"VO","engines":["codex","claude"]}` | `{"type":"enabled","worker":"<64 lowercase hex>"}`         |
| `{"action":"disable"}`                                            | `{"type":"disabled"}`                                      |
| Rejected request                                                  | `{"type":"error","reason":"busy"}`, `project` or `invalid` |

Enable accepts one or both engines in the shown order. Select VO or an active project belonging to the personal owner. Stop the current activation before another one. Disable is idempotent. EOF ends the grant and the process. On malformed framing or a failed exchange, stop the worker and close the channel. No provider login or model secret enters this protocol.

## Admission

Use the one-launch owner credential for ordinary VibeOne project requests. Enforce the exact Origin on owner POST. Reject all device routes, persistent owner and project keys, and worker requests carrying Origin. The worker uses the existing poll, heartbeat and finish endpoints with an activation-specific bearer, exactly the enabled engines and instance `personal-desktop`. It cannot submit owner commands.

Keep the current activation and eligible turn IDs in memory on the writer connection. Capture the activation before buffering a command and verify it again in the enqueue transaction. Honor matching committed receipts first. A new send or dispatch requires an approved and recently registered worker supporting every target and required input. Return HTTP 412 on a missing prerequisite. Do not create a partial batch or consume an idempotency key. Store each new turn's UUID under that generation. Timestamps and [reusable SQLite row IDs](https://www.sqlite.org/autoinc.html) cannot establish admission.

Claim only tagged work, preserving the existing per-session queue order across old and new rows. An older head still blocks that session. Keep single-lease, cancellation, actor, context and expiry checks. Recheck the project, generation and worker capability when taking and reporting a lease. Revoke on disable, successful project archive, pipe loss or exit. Interrupt this generation's active lease, retire pending decisions and pause the affected session. Earlier queued rows remain visible for manual recovery. The worker separately checks workspace identity and uses only its own approved SDK session index. Normal browser and server modes have no implicit grants.
