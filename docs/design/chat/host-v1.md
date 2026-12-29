# Host v1

[简体中文](host-v1.zh-CN.md) · [Decision](../../adr/0004-chat-hosts.md)

[Supervised desktop mode](desktop-grants.md) on the Rust Host uses temporary credentials and denies device access. Check matching receipts first. If the grant or selected execution capability no longer covers a new send or dispatch, return HTTP 412 without enqueuing or consuming the receipt key. This restriction does not apply to a standalone Host.

All timestamps are UTC epoch milliseconds. JSON keys use camelCase. Use the exact envelopes below. Empty arrays stay arrays. Keys are independent secrets supplied by environment, 32+ ASCII characters. Requests use Authorization Bearer. The browser keeps only the entered access key in memory. Project commands require Idempotency-Key (UUID), scoped to project and actor. Check the exact payload on replay and return the same result or 409. Reject malformed or oversized requests, unknown fields and conflicts. No CORS. Match Host and Origin against CHAT_ORIGIN, reject nonloopback plaintext. Serve the static CHAT_WEB directory at / and /assets, excluding links and traversal. Provide GET /healthz. CHAT_LISTEN defaults to 127.0.0.1:4320. Rust CLI vibeone-local uses CHAT_DB (SQLite file), Go cmd/chat-host uses CHAT_DATABASE_URL (PostgreSQL). Apply migrations automatically before serving. Both read the JSON file CHAT_CONFIG.

```json
{"users":[{"id":"alice","name":"Alice","key":"CHAT_ALICE"}],"projects":[{"id":"VO","name":"VibeOne","members":[{"id":"alice","role":"admin"}],"runnerKey":"CHAT_NODE"}]}
```

Project IDs use [A-Za-z][A-Za-z0-9_-]{0,47}. Member roles admin, member and viewer. Only admins manage agents. Members and admins can create, edit and control shared sessions. Viewers read. runnerKey optional per project, never a user credential. Never return secrets, SDK context handles or leases to users.

- GET /v1/me → {host:"local"|"server",user:{id,name},projects:[{id,name,role}]}
- GET /v1/projects/{project}/space → {agents:[Agent],sessions:[Session],engines:string[],inputs?:string[]}. Only list engines and [optional inputs](node-options.md) for a configured node with a valid poll, heartbeat or finish less than 45 seconds ago. Current Hosts always return inputs as a subset of ["effort","jpeg"] in that order. An empty list means no confirmed options. Treat a missing field from older Hosts as unknown. Seed a fixed agent {id:"steward",name:"管家",role:"项目协调",engine:"codex",fixed:true}. Offline sending creates a durable queued turn. Sessions sorted by updatedAt descending.
- Agent {id,name,role,engine:"codex"|"claude",fixed:boolean}. Unique name within project. Session {id,title,agentIds:string[],pinned:boolean,archived:boolean,paused:boolean,updatedAt,turnCount:number,queued:number,active:boolean}. First agent leads unless the message explicitly selects another member. Private and group contexts stay separate.
- GET /v1/projects/{project}/sessions/{id}?before=N&limit=40 → {session:Session,turns:Turn[],hasMore:boolean}. Ascending seq in latest page, before exclusive. Default 40, maximum 100.
- Turn {id,seq:number,text,agentId,author:string,status:"queued"|"running"|"cancelling"|"cancelled"|"failed"|"interrupted"|"succeeded",answer:string,steps:[{kind:"tool"|"plan"|"notice",text:string}],createdAt,updatedAt,error?:string,usage?:{input:number,output:number}}. Author is user name. Text ≤32000 UTF-8 bytes. Answer ≤128 KiB. Max 80 steps of 1024 UTF-8 bytes. No raw SDK events. IDs except fixed agent are UUIDs.
- POST /v1/projects/{project}/commands → {id:string}. Return affected session, agent or turn ID. Base text commands have the following bodies. See additional commands below.
```
{type:"agent.create",name,role,engine}
{type:"agent.edit",id,name,role}
{type:"agent.remove",id}
{type:"session.create",title,agentIds}
{type:"session.members",id,previous:string[],agentIds:string[]}
{type:"session.clear",id,turnCount:number}
{type:"session.rename",id,title}
{type:"session.pin",id,value:boolean}
{type:"session.archive",id,value:boolean}
{type:"session.pause",id,value:boolean}
{type:"session.reset",id}
{type:"turn.send",id:sessionId,text,agentId}
{type:"turn.cancel",id:turnId}
```
[Session controls](roster.md) require an unarchived session. Membership updates compare the previous ordered IDs and require an idle session. Keep agents with history. Clearing compares the total turn count, cancels waiting turns and preserves history, active work and pause state. Stale requests return 409.

Agent names 1..64 bytes, roles 1..2048 bytes, titles 1..240 bytes, all nonblank. Agents cannot be removed while referenced. Refuse editing/removing the steward. Refuse editing agents in active sessions. 1..8 distinct agent IDs per session. Do not archive or reset with active or queued work. Reject sends on archived sessions and unknown agents, cap waiting turns at 20. Cancel queued directly or request cancellation of running work and pause its session. Failure and interruption pause the queue. Reset removes all provider contexts in that session but retains the transcript. Reads reflect committed writes from any client. UI uses polling with bounded pages and refresh on focus.
- POST /v1/nodes/{project}/poll using that project's node bearer, body {instance:string,engines:string[],inputs?:string[]} with 1..2 distinct engines. Optional inputs must contain one or both of effort and jpeg without duplicates. Omitting inputs clears earlier declarations. The response is null or {id:turnId,lease,sessionId,agentId,agentName,role,engine,text,context?:string,effort?:string,images?:string[]}. Work that requires an undeclared input stays queued. No Idempotency-Key for node routes. One active lease per project initially, FIFO among eligible heads, never skip a queued turn within a session. Context is an opaque SDK identifier scoped by project/session/agent. Keep work with the same node identity across restarts. Instance is a stable machine name (1..64 ASCII letters/digits, underscore or hyphen). A different node must not take over a live instance.
- POST /v1/nodes/{project}/heartbeat → {cancel:boolean,decision?}. Body {id,lease,answer?,steps?,context?,request?}. Partial answer and steps are cumulative replacements. POST /v1/nodes/{project}/finish → {status:string}. Body {id,lease,status:"succeeded"|"failed"|"cancelled",answer,steps,context?,usage?,error?}. Error is one of sdk_error, context_error, cancelled, limit, offline. Only persist an SDK context for the same binding. Random lease of at least 32 bytes, check with current owner and deadline. Revoke on finish. Cancellation dominates late success. Recover expired leases (60 s) as interrupted and pause instead of replaying. All errors {code,message}, HTTP 400/401/403/404/409/413/429/503. Logs omit payloads and credentials.

## Additional routes and guarded commands

Keep the base text contract for previous v1 clients. The following operations use the same authentication and isolation unless a separate identity is explicitly specified. All user commands below go through the same receipt and project transaction.

| Operation | Conditions |
| --- | --- |
| `GET /v1/me/activity/{filter}/{page}` | [Home](overview.md) reports 24 conversations per zero-based page from currently authorized projects. |
| `POST /v1/projects/{project}/lookup` | [Read-only search](lookup.md) uses an origin-checked body without a write receipt. |
| `GET /v1/projects/{project}/resources/{kind}/{id}` | [Queue, images, library and archive](operations.md), [individual inbox](decisions.md) and [bounded aggregate usage](insights.md) have different visibility. |
| `GET /v1/projects/{project}/resources/records/{collection}` and `record.save` | [Project records](../../adr/0006-one-workspace.md) share the same project permissions and receipts. Read a collection and condition each save on the last revision. Device and node credentials do not qualify. |
| `team.create` | [Administrators](teams.md) submit a title and reviewed members. Create the roles and the conversation atomically. |
| `turn.dispatch`, `turn.revise`, `session.order` | [Dispatch and queue](operations.md) support optional inputs, checking the previous text and comparing the full ordered list of waiting IDs. A turn may include `dispatch` metadata. |
| `turn.respond` | [One-time callback](decisions.md). A matching heartbeat may include a request or receive a decision. A node must honor cancellation before acting. |
| `session.delete` | [Permanent archive removal](retention.md) requires administrator access and exact ID, title, last update and turn count. |
| `/v1/personal/projects` | [Personal mode](personal-projects.md) declares `personalProjects: true` on `GET /v1/me`. An explicitly configured Host does not expose this management interface. |
| `/v1/projects/{project}/devices` and `/v1/devices/...` | [Pair and revoke](devices.md) use their own one-time challenge, deadlines and Device authorization scheme. A paired device cannot use primary credentials or commands through this flow. |

Use [the HTTP fixtures](../../../scripts/chat-contract.mjs) and [workbench contract](../../../scripts/chat-workbench-contract.mjs) against each supported implementation. Reject unknown options. A missing declaration means no optional input has been negotiated.
