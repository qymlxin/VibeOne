# VibeOne Remote Machine Maintenance & AI-Controlled Operations: PRD & Overall Solution

简体中文版：[prd-and-solution.zh-CN.md](./prd-and-solution.zh-CN.md)

> This document defines the product requirements and five-layer security architecture for `VibeOne` (v2 Rust microkernel + Desktop/CLI/Phone clients) and `VibeOnePlugin`, establishing the foundation for **Remote Machine Maintenance → AI-Controlled Operations → Release Pipelines**.

---

## 1. Context & Strategic Positioning

### 1.1 Problem Statement
VibeOne already covers the **local code workspace** lifecycle (multi-project spaces, ReAct/ACP multi-agent collaboration, file explorer, Git diffs, local PTY terminal, and mobile remote approval). Immediately downstream of coding are **server maintenance, log triage, deployment, and production operations**:
- **Human Workflow Friction**: Developers constantly context-switch between VibeOne and standalone SSH/SFTP tools (HexHub, Termius, FinalShell), leaving server assets disconnected from projects.
- **AI Security Gap**: Giving a coding agent raw access to local `ssh` binaries risks **credential leakage, accidental production damage, unapproved mutations, and cross-environment privilege escalation**.

### 1.2 Core Abstraction: Remote Machines as First-Class `ExternalResource`
Rather than building an isolated SSH tab, VibeOne introduces **`ExternalResource`** as a first-class kernel primitive:
- **Current Focus**: `ssh_host` (remote Linux/macOS servers) delivering a modern **HexHub-style** maintenance experience while exposing strictly governed tools to AI agents.
- **Future Evolution**: The same resource registry, project binding, credential vault, policy engine, and audit log naturally extend to `docker_host`, `k8s_cluster`, `database`, `ci_runner`, and `cloud_env` for end-to-end **release automation and AIOps**.

---

## 2. Target Users & Primary Scenarios

| Persona / Scenario | Needs | Value Delivered |
| --- | --- | --- |
| **Full-Stack / Backend Developer (Daily Ops)** | Register dev/staging/prod hosts, open SSH terminals, transfer/edit files via SFTP, inspect CPU/memory/containers | Zero-context-switch, HexHub-grade server maintenance directly inside VibeOne |
| **Developer + AI Troubleshooting (AI Ops)** | Reference `@host:staging-api-01` in chat so AI inspects Nginx/app logs, diagnoses 502s, and proposes fixes | Read-only probing runs safely; mutations pause for desktop/phone human approval |
| **Release Owner (Future Release Prep)** | Bind `staging`/`prod` hosts to a project and grant a time-bounded Ops Lease for an agent to follow a release runbook | Deterministic environment ceilings, expiring leases, command sandboxing, and full auditability |

---

## 3. Product Requirements Document (PRD)

### 3.1 Information Architecture & Entry Points
1. **Global Entry (`ActivityRail`)**: Add a **Resources / Hosts** icon opening the global asset center (HexHub-style grouped host tree + multi-tab SSH/SFTP/Monitoring/Sandbox workbench).
2. **Project Binding (`Project Space`)**: Projects bind 0–N remote hosts with environment roles (`dev` / `staging` / `prod`) and default deployment paths (e.g., `/srv/apps/vibeone`).
3. **Chat & Context Workbench Integration**:
   - Composer supports `@host:<alias>` mentions; the right-hand `ContextWorkbench` can open remote SSH/SFTP tabs directly.
   - Session header surfaces **mounted external resources, highest active environment tier (e.g. red `PROD` badge), and AI permission mode**.
4. **Cross-Client Sync (Desktop / CLI / Phone)**:
   - The existing mobile remote gate receives high-risk remote approval requests showing host alias, environment tier, exact command, matched policy rules, and one-tap **Approve Once / Deny**.

### 3.2 Feature Scope by Priority

#### P0 (MVP Must-Have: Assets + Core SSH/SFTP + Security Foundation)
| Module | Capabilities | Details |
| --- | --- | --- |
| **Host Asset Management** | CRUD & Grouping | Alias, hostname/IP, port, username, folders, environment tier (`dev`/`staging`/`prod`), tags, notes |
| | Auth Methods | Private key file (with passphrase), inline private key (vault-encrypted), `ssh-agent`, password (vault-encrypted) |
| | Jump Host (Bastion) | Single-hop and multi-hop JumpHost chaining by referencing another host in the asset registry |
| | `~/.ssh/config` Import | Parse local SSH config with preview and batch import (`Host`, `User`, `Port`, `IdentityFile`, `ProxyJump`) |
| | Host Key Verification (TOFU) | Display SHA256 fingerprint on first connect; hard-block with warning modal if the key ever changes (MITM defense) |
| **HexHub-Style Terminal** | Multi-Tab SSH Terminal | xterm.js + pure-Rust SSH PTY WebSocket, concurrent sessions, auto-reconnect, search, font/theme sync |
| | Command Snippets | Global/project/host reusable snippets with placeholder prompts and one-click send |
| **SFTP File Manager** | Browse & Transfer | Tree/list view, breadcrumbs, permissions/size/mtime, create/rename/delete, drag-and-drop upload/download |
| | In-App Remote Editor | Reuse VibeOne's CodeMirror 6 editor with Diff preview before saving remote config files |
| **AI External Resource** | Explicit Mounting | Unmounted hosts are completely invisible to AI; sessions/projects must explicitly mount resources |
| | Governed AI Toolset | `remote_host_list`, `remote_exec`, `remote_sftp_list`, `remote_sftp_read`, `remote_sftp_write`, `remote_metrics`, `remote_service_inspect` |
| **Five-Layer Sandbox** | Vault + Policy + Approvals + Audit | Detailed in Section 4; every hard security boundary is mandatory in P0 |

#### P1 (Enhanced Ops & Release Readiness)
- **Live Host Telemetry**: Lightweight read-only sampling for CPU, memory, swap, disk mounts, network I/O, load average, and uptime.
- **Docker / Systemd Panel**: Inspect containers/services, stream logs, restart/stop (gated by sandbox & approvals), open container shell.
- **Multi-Host Command Broadcast**: Synchronized manual input across selected terminals (with explicit extra confirmation for `prod`).
- **SSH Port Forwarding (Tunnels)**: Local (`-L`), remote (`-R`), and dynamic SOCKS5 (`-D`) tunnels.
- **Time-Bounded Ops Lease (Release Window)**: Issue scoped, expiring leases (host + directory + allowed commands + TTL) with a one-click Kill Switch.
- **Audit Log Center**: Filter remote audit trails by host, session, actor, risk tier, and time; export JSON/CSV.

#### P2 (Future Release Pipelines & Resource Ecosystem)
- **Declarative Release Runbook Skills**: Combine `.agents/skills` with build → upload → backup → rolling restart → health check → rollback flows.
- **Multi-Agent Release Collaboration**: Separate roles in project groups (e.g., Dev Agent vs. Ops Agent with scoped environment permissions).
- **Broader External Resources**: Extend the same protocol to Kubernetes clusters, PostgreSQL/MySQL/Redis, and object storage.

---

## 4. Core Security Architecture: Five-Layer Defense-in-Depth Sandbox

> **Design Principle**: Prompt instructions alone are never a security boundary. Every constraint below is enforced **deterministically in Rust inside `vibeone-core` / `vibeone-daemon`** and cannot be bypassed by any LLM or prompt injection.

```mermaid
flowchart TB
    AI["AI Agent (ReAct / ACP Codex / Claude)"] -->|"resourceId + structured args only"| L1["Layer 1: Scope & Visibility Check<br/>(Explicitly mounted project/session hosts only)"]
    L1 --> L2["Layer 2: Static Shell AST & Path Sandbox<br/>(Split pipes/subshells/redirects · L0-L3 risk · SFTP allowlist)"]
    L2 -->|"L3 Forbidden"| BLOCK["Hard Block + Security Alert"]
    L2 -->|"L0 ReadOnly (Policy Allowed)"| EXEC["Layer 4: Rust Credential Vault & SSH Executor<br/>(OS Keychain · Zero-Secret-to-LLM · Timeout/Output Caps)"]
    L2 -->|"L1 / L2 Requires Gate"| L3["Layer 3: Cross-Client Approval Gate & Ops Lease<br/>(Desktop / Phone Card · Mandatory Prod Confirmation)"]
    L3 -->|"Approved / Valid Lease"| EXEC
    L3 -->|"Denied / Timeout"| DENY["Return Denial Reason to AI"]
    EXEC --> REDACT["Layer 5: Secret Redaction + Immutable Audit Log<br/>(Mask secrets · SQLite audit · Least-privilege remote user)"]
    REDACT -->|"Redacted summary + exit code only"| AI
```

### Layer 1: Complete Credential Isolation (Zero-Secret-to-LLM)
1. **Vault Storage**: Passwords, private keys, and passphrases are **never stored in plaintext in SQLite**. They live in the OS Keychain (macOS Keychain / Windows Credential Manager / Linux Secret Service) and are referenced only by an opaque `credential_ref`.
2. **Zero Exposure to AI**: Agents only see `resourceId`, `alias`, `env`, `tags`, `allowedPaths`, and `capabilities` — never keys, passphrases, or passwords.
3. **Real-Time Output Redaction**: Before returning stdout/stderr or file content to an agent, the kernel masks secrets (`PRIVATE KEY`, `AWS_SECRET`, `Bearer `, `PASSWORD=`, `SECRET=`, etc.).

### Layer 2: Resource Scope & Environment Ceiling
1. **Default Deny**: Hosts in the global registry are invisible to AI until explicitly bound to a project and mounted into the session.
2. **Environment Security Ceiling**: Every host declares an `EnvironmentTier` that enforces an unbreakable upper bound:

| Environment Tier | Visual Badge | Default AI Mode | Auto-Allow L1 Scoped Writes? | Can Global `full_access` Skip L2 Approval? |
| --- | --- | --- | --- | --- |
| `dev` | Blue | `guarded_ops` | Allowed within `allowed_paths` | Only if explicitly enabled on the host |
| `staging` | Amber | `guarded_ops` | Only within an active Ops Lease | **Forbidden** (L2 always requires approval) |
| `prod` | Red | `read_only` | **Permanently Forbidden** | **Permanently Forbidden (Hard-Coded Red Line)** |

### Layer 3: Static Shell & Path Sandbox Engine

#### 3.1 Shell AST Parsing & Four-Tier Risk Classification
Never rely on naive command prefix matching (easily bypassed via `ls && rm -rf /`, `$(...)`, or base64 pipes). The kernel parses POSIX shell syntax into atomic commands, pipelines, command substitutions, and redirections, taking the **maximum risk tier** across all nodes:

| Risk Tier | Definition | Representative Commands | Default Action |
| --- | --- | --- | --- |
| **L0 `ReadOnly`** | Side-effect-free inspection and log reading | `ls`, `cat` (non-sensitive), `head`, `tail`, `grep`, `ps`, `df`, `free`, `uptime`, `docker ps`, `docker logs`, `systemctl status`, `ss -tlnp` | Auto-allow when permitted by host policy |
| **L1 `ScopedWrite`** | File mutations or builds strictly inside `allowed_paths` | Writing configs, extracting artifacts, `mkdir`, `cp`, `npm run build` inside `/srv/apps/demo` | Policy/Lease on `dev`; approval required on `staging`/`prod` |
| **L2 `Privileged / Ops`** | Service/container lifecycle, package management, `sudo`, writes outside `allowed_paths`, unknown scripts | `systemctl restart/stop`, `docker restart/rm/up`, `nginx -s reload`, `kill`, `apt`/`yum`, `chmod`/`chown`, `sudo ...` | **Blocking Cross-Client Approval Card** (shows host, env, matched rules, rollback hint) |
| **L3 `Forbidden`** | Destructive, privilege-escalation, persistence, exfiltration, or anti-audit commands | `rm -rf /` or `/*`, `mkfs`, `dd of=/dev/`, editing `/etc/ssh/sshd_config` or `authorized_keys`, reading `/etc/shadow` or `~/.ssh/id_*`, reverse shells, `curl ... \| sh`, base64-to-shell, clearing logs/history | **Hard Kernel Block (no approval bypass)** + security audit alert |

#### 3.2 SFTP & File Sandbox
- **Path Allowlists & Denylists**: Explicit `allowed_paths` (read/write), `readonly_paths`, and hard-denied sensitive paths (`/etc/ssh`, `/etc/shadow`, `~/.ssh`).
- **Symlink Escape Prevention**: Resolve remote canonical paths via SFTP `realpath` before every write.
- **Size Limits & Auto-Backup**: Default write cap ≤ 5 MB; automatically back up overwritten files to enable Diff review and quick rollback.

#### 3.3 Resource Quotas & Circuit Breakers
- Default exec timeout: 30s (up to 300s for release operations), terminating the remote channel on timeout.
- Output cap: 128 KB head/tail truncation to protect memory and context windows.
- Concurrency cap: Max 2 concurrent AI executions per host to prevent runaway loops.

### Layer 4: Cross-Client Approval Gate & Time-Bounded Ops Lease
1. **Native Approval Reuse**: Extends `VibeOneKernel`'s `PendingApproval` + `oneshot` gate and `TrajectoryStep::Approval` with host/env/rule/rollback metadata synced across Desktop, CLI, and Phone.
2. **Ops Lease Instead of Perpetual `ApproveAlways`**: Grants time-bounded, path-bounded, command-bounded permissions (e.g. 15 minutes) paired with a persistent countdown bar and one-click **Revoke All & Kill Active AI SSH Channels**.

### Layer 5: Remote Least Privilege & Immutable Audit Trail
1. **Separate Human & AI Accounts**: Supports dedicated low-privilege remote SSH credentials (`ai_username`) plus a built-in generator for remote least-privilege bootstrap scripts (restricted group, deployment dir ownership, narrow `sudoers`).
2. **Full Audit Log**: Records every human and AI remote action (`actor`, `session_id`, `turn_id`, `approval_id`, `lease_id`, `resource_id`, `env`, `risk_tier`, `decision`, `exit_code`, `duration_ms`, redacted summary & SHA256) in SQLite.

---

## 5. Non-Functional Requirements

| Dimension | Targets & Constraints |
| --- | --- |
| **Reliability** | SSH pool with 15s keepalive, disconnect detection, one-click reconnect, graceful channel cleanup on exit |
| **Performance** | Batched terminal frame rendering (60fps under heavy logs); streaming chunked SFTP transfers with progress & cancel |
| **Local-First Privacy** | All configs and audit logs stay local in `~/.vibeone/` (`0600`); secrets exclusively in OS Keychain |
| **Internationalization** | Paired English & Simplified Chinese docs and i18n-ready UI strings (per `AGENTS.md`) |
| **Cross-Platform** | 100% pure Rust SSH/SFTP/Policy stack supporting macOS, Linux, and Windows with no external `ssh` binary dependency |
