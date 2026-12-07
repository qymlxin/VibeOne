# VibeOne Remote Machine Maintenance & AI-Controlled Operations: Technical Architecture

简体中文版：[tech-architecture.zh-CN.md](./tech-architecture.zh-CN.md)

> This architecture aligns directly with `VibeOne` v2 (`crates/protocol`, `crates/core`, `crates/daemon`, `crates/plugins-builtin`, `crates/cli`, `apps/desktop`) and `VibeOnePlugin`, maximizing reuse of existing abstractions with zero breaking changes.

---

## 1. Repository Boundary Decision (`VibeOne` vs `VibeOnePlugin`)

We adopt a **"Rust Kernel Trusted Computing Base + Pluggable Ops UI & Resource Adapters"** split:

| Repository | Owned Modules | Architectural Rationale |
| --- | --- | --- |
| **`VibeOne` (Core Host)** | • `crates/protocol`: Strongly typed schemas for external resources, SSH config, sandbox policies, leases, audit entries<br>• `crates/remote-ssh`: Pure-Rust async SSH/SFTP pool, JumpHost tunneling, port forwarding, HostKey TOFU verification<br>• `crates/security-policy`: POSIX Shell AST/lexer analyzer, L0–L3 risk evaluator, SFTP path sandbox, secret redactor<br>• `crates/core`: `ResourceManager`, `CredentialVault` (OS Keychain), `OpsLeaseManager`, cross-client approval integration, SQLite persistence & audit<br>• `crates/daemon`: `/v2/resources/*` REST API, `/v2/resources/{id}/ssh/ws` WebSocket PTY, streaming SFTP endpoints, **built-in Local MCP Bridge**<br>• `crates/plugins-builtin`: `builtin.tools.remote_ssh` (exposed to `ReAct`)<br>• `apps/desktop`: `ActivityRail` entry, global resource hub shell, Chat `@host:` mentions, enhanced approval cards | Credentials, SSH connection multiplexing, command sandboxing, cross-client approvals, and audit logging form the **Trusted Computing Base (TCB)** and must live in the shared Rust microkernel so Desktop, CLI, and Phone share one source of truth |
| **`VibeOnePlugin` (Official Plugins)** | • `remote-ops`: HexHub-style advanced UI panels (telemetry charts, Docker/Systemd panels, snippet library, multi-host command broadcast)<br>• Future adapters: `resource-docker`, `resource-k8s`, `resource-db` | Ops dashboards and ecosystem adapters evolve rapidly and can ship independently without rebuilding the desktop binary |

---

## 2. System Architecture & Sequence Flow

### 2.1 Layered Architecture

```mermaid
flowchart LR
    subgraph Clients["Multi-Client Surface"]
        DT["Desktop (Electron / Tauri)<br/>Resource Hub + xterm + SFTP + Approvals"]
        CLI["vibeone-cli / Future TUI<br/>vibeone host list / ssh / approve"]
        PH["Phone Remote Web<br/>Remote Approvals + Status"]
        PLG["VibeOnePlugin<br/>HexHub-Style Extension Panels (app.mjs)"]
    end

    subgraph Daemon["vibeone-daemon (127.0.0.1 REST + WS + Local MCP)"]
        API["REST: /v2/resources/*<br/>SFTP, Telemetry, Policy, Audit"]
        WS_SSH["WS: /v2/resources/{id}/ssh/ws<br/>(Reuses terminal_ws binary frame protocol)"]
        WS_EVT["WS: /v2/events<br/>(Resource / Approval / Lease broadcast)"]
        MCP["Local MCP Server<br/>(Bridge for Codex / Claude ACP)"]
    end

    subgraph Kernel["vibeone-core (VibeOneKernel)"]
        RM["ResourceManager<br/>Inventory / Bindings / Probes"]
        PE["PolicyEngine<br/>Shell AST + L0-L3 + Allowlist + Redactor"]
        AG["ApprovalGate & OpsLease<br/>Blocking Approvals + TTL Leases"]
        VAULT["CredentialVault<br/>OS Keychain + AES-GCM Fallback"]
        SQL["V2Store (SQLite WAL)<br/>Resources / Policies / Audit Tables"]
    end

    subgraph Engine["crates/remote-ssh (Pure Rust Async)"]
        POOL["SSH Session Pool<br/>russh + ProxyJump + Keepalive"]
        SFTP["SFTP Client<br/>russh-sftp (realpath / streaming I/O)"]
        TUN["Port Forwarder<br/>Local / Remote / SOCKS5"]
    end

    subgraph Agents["AI Execution Engines"]
        REACT["builtin.loop.react"]
        ACP["builtin.loop.acp<br/>(Codex / Claude Code)"]
    end

    DT & CLI & PH & PLG --> API & WS_SSH & WS_EVT
    REACT -->|"builtin.tools.remote_ssh"| PE
    ACP -->|"MCP stdio/SSE (Zero Secrets)"| MCP --> PE
    API --> RM & PE & AG
    WS_SSH --> POOL
    PE --> AG --> POOL & SFTP
    RM --> VAULT & SQL
    POOL & SFTP & TUN -->|"SSHv2 (TCP / JumpHost)"| HOST[("Remote Linux / macOS Server")]
```

### 2.2 End-to-End AI Execution Sequence (Unified for ReAct & ACP)

```mermaid
sequenceDiagram
    actor User as Developer (Desktop / Phone)
    participant Agent as AI Agent (ReAct or ACP)
    participant Bridge as Tool / Local MCP Bridge
    participant Policy as Security Policy Engine
    participant Kernel as VibeOneKernel (Approval & Lease)
    participant SSH as crates/remote-ssh (russh Pool)
    participant Remote as Remote Host (staging-api-01)

    User->>Agent: "@staging-api-01 inspect nginx 502s and reload if needed"
    Agent->>Bridge: remote_exec(resourceId="res-01", cmd="tail -n 100 /var/log/nginx/error.log")
    Bridge->>Policy: evaluate(session, "res-01", cmd)
    Policy-->>Bridge: L0 ReadOnly (Allowed by Policy)
    Bridge->>SSH: exec(channel, cmd, timeout=30s)
    SSH->>Remote: SSH exec channel
    Remote-->>SSH: stdout + exit_code=0
    SSH->>Policy: redact_secrets(stdout) + write_audit(L0)
    Policy-->>Agent: Return redacted log excerpt

    Agent->>Bridge: remote_exec(resourceId="res-01", cmd="sudo nginx -t && sudo systemctl reload nginx")
    Bridge->>Policy: evaluate(session, "res-01", cmd)
    Policy-->>Bridge: L2 Privileged (Requires Approval, matched=["sudo","systemctl reload"])
    Bridge->>Kernel: request_approval(host="staging-api-01", env="staging", risk=High, cmd)
    Kernel-->>User: WS broadcast TrajectoryStep::Approval (Desktop + Phone)
    User->>Kernel: Click "Approve Once" (or grant 15m Ops Lease)
    Kernel-->>Bridge: ApprovalDecision::ApproveOnce
    Bridge->>SSH: exec(channel, cmd, timeout=30s)
    SSH->>Remote: SSH exec channel
    Remote-->>SSH: stdout + exit_code=0
    SSH->>Policy: redact_secrets(stdout) + write_audit(L2, approval_id)
    Policy-->>Agent: Return execution result
    Agent-->>User: Report 502 root cause & reload verification
```

---

## 3. Technology Choices & Trade-Offs

### 3.1 SSH/SFTP Crate Selection: `russh` (Recommended) vs `ssh2` vs `openssh` Subprocess

| Dimension | `russh` + `russh-sftp` (**Recommended**) | `ssh2` (libssh2 C bindings) | `openssh` (subprocess wrapper) |
| --- | --- | --- | --- |
| **Async Model** | Native Tokio async with lightweight channel multiplexing | Blocking I/O requiring `spawn_blocking` pools | Subprocess-heavy; ControlMaster unavailable on Windows |
| **Cross-Platform Packaging** | 100% pure Rust; zero OpenSSL/libssh2 C toolchain issues | Frequent OpenSSL/libssh2 cross-compile friction | Inconsistent Windows OpenSSH behavior; fragile password prompts |
| **Advanced Features** | Native multi-hop JumpHost (`direct-tcpip`), PTY, SFTP, port forwarding, HostKey callbacks | JumpHost and forwarding require manual plumbing | Version-dependent; difficult to unify streaming & auditing |
| **Security & Control** | Keys remain in memory; fine-grained per-channel interception | Subject to C library memory safety | Often requires temp key files or askpass hacks |

### 3.2 Credential Vault
- **Primary**: `keyring` crate (macOS Keychain / Windows Credential Manager / Linux Secret Service) under `service="dev.vibeone.credentials"`, `account="cred:<uuid>"`.
- **Headless Fallback (Linux/CI without secret service)**: Local `argon2` + `aes-256-gcm` encrypted vault at `~/.vibeone/vault.enc` (`0600`).

### 3.3 Static Shell Policy Engine (`crates/security-policy`)
Two-stage deterministic analysis instead of fragile regexes:
1. **POSIX Shell Lexing & AST Splitting**: Extract simple commands, pipelines/chaining (`|`, `&&`, `||`, `;`, `&`), subshells/substitutions (`$(...)`, `` `...` ``, `bash -c`, `eval`), and redirections (`>`, `>>`, `/dev/tcp/...`).
2. **Rule Evaluator**: Evaluate every AST node independently; escalate dynamic indirect execution or base64-to-shell pipes to **L3 Forbidden**; take `max(node_risk)` and emit structured `RuleHit` explanations for UI approval cards.

### 3.4 Unified Sandbox for ACP Agents: Loopback MCP Bridge
`builtin.loop.react` invokes tools directly via `PluginContext`, whereas external ACP agents (`builtin.loop.acp` driving Codex / Claude Code) run as separate processes. To enforce identical security guarantees, `vibeone-daemon` exposes a **Loopback MCP Server** (`/v2/mcp/resources?session_id=...`) authenticated with a short-lived session token. When a session mounts remote resources, VibeOne injects `vibeone-remote-ops` as an MCP server into the ACP session — routing 100% of external agent calls through `VibeOneKernel`'s `PolicyEngine`, `ApprovalGate`, `CredentialVault`, and audit store.

---

## 4. Protocol & Storage Schemas

### 4.1 `crates/protocol/src/resource.rs` (Draft Types)
See the Rust definitions in [tech-architecture.zh-CN.md](./tech-architecture.zh-CN.md#41-cratesprotocolsrcresourcers-核心结构体草案) — covering `ResourceKind`, `EnvironmentTier`, `AiResourceMode`, `SshHostConfig`, `ResourceSandboxPolicy`, and `OpsLease`.

### 4.2 New `DaemonEventKind` Variants
- `ResourceSaved { resource: ExternalResourceSummary }`
- `ResourceDeleted { resource_id: String }`
- `ResourceHealthUpdated { resource_id: String, status: HostStatus, metrics: Option<HostMetricsSnapshot> }`
- `OpsLeaseChanged { leases: Vec<OpsLease> }`
- `RemoteAuditAppended { entry: RemoteAuditEntry }`
- Backward-compatible extension to `TrajectoryStep::Approval` adding `context: Option<ApprovalContext>`.

### 4.3 SQLite v2 Schema Additions (`crates/core/src/store.rs`)
Adds four tables (full DDL in [tech-architecture.zh-CN.md](./tech-architecture.zh-CN.md#43-sqlite-v2-schema-扩展cratescoresrcstorers)):
- `external_resources` — host metadata, `SshHostConfig` (opaque `credential_ref` only), and `ResourceSandboxPolicy`.
- `project_resource_bindings` — many-to-many project bindings with optional stricter policy overrides (never relaxing environment ceilings).
- `ops_leases` — expiring release/maintenance grants with revocation timestamps.
- `remote_audit_logs` — indexed immutable trail of all human and AI remote actions.

---

## 5. Daemon REST & WebSocket Contract

### 5.1 REST Endpoints (Protected by Bearer Token Middleware)
| Route | Method | Purpose |
| --- | --- | --- |
| `/v2/resources` | `GET` / `POST` | List redacted resource summaries / create or update host (writes secrets to Keychain) |
| `/v2/resources/{id}` | `DELETE` | Delete host, purge Keychain entry, close pooled sessions |
| `/v2/resources/import-ssh-config` | `POST` | Parse `~/.ssh/config` and return import preview |
| `/v2/resources/{id}/test` | `POST` | Test connectivity, return latency, OS info, and TOFU HostKey fingerprint |
| `/v2/resources/{id}/trust-host-key` | `POST` | Pin SHA256 HostKey fingerprint |
| `/v2/resources/{id}/metrics` | `GET` | Fetch CPU/memory/disk/load/uptime snapshot |
| `/v2/resources/{id}/policy/dry-run` | `POST` | Simulate policy evaluation for a command/path |
| `/v2/resources/{id}/sftp/list` | `GET` | List remote directory entries |
| `/v2/resources/{id}/sftp/read` | `GET` | Read remote text file |
| `/v2/resources/{id}/sftp/write` | `PUT` | Write remote text file with auto-backup & Diff support |
| `/v2/resources/{id}/sftp/upload` & `download` | `POST` / `GET` | Streaming file upload/download |
| `/v2/projects/{pid}/resources` | `GET` / `PUT` | Manage project-level resource bindings |
| `/v2/leases` & `/v2/leases/{id}/revoke` | `GET` / `POST` | Issue, list, and revoke `OpsLease` grants (plus `/v2/leases/revoke-all` Kill Switch) |
| `/v2/audit/remote` | `GET` | Paginated query & export of remote audit logs |

### 5.2 SSH Terminal WebSocket (`/v2/resources/{id}/ssh/ws`)
Reuses the exact binary + JSON control frame protocol from `crates/daemon/src/terminal_ws.rs` (`Message::Binary` for PTY streams; `{"type":"resize","cols":120,"rows":36}` and `{"type":"input","data":"..."}`), enabling xterm.js in Desktop and `VibeOnePlugin` to attach without `node-pty` or local `ssh` binaries.

---

## 6. AI Tool Contracts (`builtin.tools.remote_ssh` + Local MCP)

| Tool Name | Parameters | Default Risk | Description |
| --- | --- | --- | --- |
| `remote_host_list` | `project_only?: bool` | L0 | List mounted host aliases, environments, allowed paths, and AI modes visible to this session |
| `remote_metrics` | `resource_id` | L0 | Collect CPU, memory, disk, load, uptime, and top processes |
| `remote_sftp_list` | `resource_id, path` | L0 | List remote directory entries within allowed paths |
| `remote_sftp_read` | `resource_id, path, start_line?, end_line?` | L0 | Paginated safe remote file read with path checks and secret redaction |
| `remote_sftp_write` | `resource_id, path, content, reason` | L1/L2 | Scoped remote file write with backup, Diff preview, and environment approval |
| `remote_exec` | `resource_id, command, cwd?, timeout_secs?, reason` | Dynamic L0–L3 | Execute shell command through AST risk classifier, approval/lease gate, and redactor |
| `remote_service_inspect` | `resource_id, kind: "docker" \| "systemd", name?` | L0 | Structured read-only query of Docker containers or systemd units & recent logs |

---

## 7. Frontend & Plugin Reuse Notes
- Reuse `apps/desktop/src/styles/globals.css` semantic light/dark tokens; highlight `prod` hosts with unmistakable red warning badges.
- Reuse `@xterm/xterm` + `@xterm/addon-fit`, `@pierre/trees`, `@codemirror/*`, `@pierre/diffs`, and `ApprovalInlineCard.tsx`.
