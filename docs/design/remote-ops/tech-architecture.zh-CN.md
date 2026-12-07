# VibeOne 远程机器维护与 AI 受控运维：技术方案

English version: [tech-architecture.en.md](./tech-architecture.en.md)

> 本技术方案严格基于 `VibeOne` v2 现有架构（`crates/protocol`、`crates/core`、`crates/daemon`、`crates/plugins-builtin`、`crates/cli`、`apps/desktop`）以及 `VibeOnePlugin` 插件体系设计，确保零破坏现有功能、最大化复用已有基础设施。

---

## 1. 核心架构决策：双仓边界划分（`VibeOne` vs `VibeOnePlugin`）

采用「**安全底座下沉 Rust 内核 + 运维视图与资源适配器插件化**」的清晰分层：

| 归属仓库 | 负责模块 | 架构原因 |
| --- | --- | --- |
| **`VibeOne`（核心宿主）** | • `crates/protocol`：外部资源、SSH 配置、沙箱策略、租约、审计等强类型契约<br>• `crates/remote-ssh`：纯 Rust 异步 SSH/SFTP 连接池、跳板机、隧道、HostKey TOFU 校验<br>• `crates/security-policy`：Shell AST/词法分析器、L0~L3 风险评估、路径沙箱、输出脱敏<br>• `crates/core`：`ResourceManager`、`CredentialVault`（OS Keychain）、`OpsLeaseManager`、跨端审批集成、SQLite 持久化与审计<br>• `crates/daemon`：`/v2/resources/*` REST API、`/v2/resources/{id}/ssh/ws` WebSocket PTY、SFTP 流式上传下载、**内置本地 MCP Bridge**<br>• `crates/plugins-builtin`：`builtin.tools.remote_ssh`（向 `ReAct` 暴露工具）<br>• `apps/desktop`：ActivityRail 入口、全局资源中心骨架、Chat `@host:` 引用与内联审批卡片扩展 | 凭据、SSH 套接字复用、命令沙箱、跨端审批与审计属于**不可被绕过的信任根（TCB）**，必须留在纯 Rust 内核并受单实例 Daemon 统一调度（Desktop / CLI / Phone 共享同一状态） |
| **`VibeOnePlugin`（官方插件）** | • `remote-ops`：类 HexHub 高级 UI 面板（容器面板、监控图表、快捷命令市场、批量广播等）<br>• 未来扩展插件：`resource-docker`、`resource-k8s`、`resource-db` | 运维视图与不同云/容器生态迭代频率高，放在 `VibeOnePlugin` 可在不重编桌面客户端的情况下独立发版更新 |

---

## 2. 总体技术架构与数据流

### 2.1 分层架构图

```mermaid
flowchart LR
    subgraph Clients["多端交互层"]
        DT["Desktop (Electron / Tauri)<br/>资源中心 + xterm + SFTP + 审批卡"]
        CLI["vibeone-cli / 未来 TUI<br/>vibeone host list / ssh / approve"]
        PH["Phone Remote Web<br/>远程审批 + 状态查看"]
        PLG["VibeOnePlugin<br/>类 HexHub 扩展面板 (app.mjs)"]
    end

    subgraph Daemon["vibeone-daemon (127.0.0.1 REST + WS + Local MCP)"]
        API["REST: /v2/resources/*<br/>SFTP & 监控 & 策略 & 审计"]
        WS_SSH["WS: /v2/resources/{id}/ssh/ws<br/>(复用 terminal_ws 二进制帧协议)"]
        WS_EVT["WS: /v2/events<br/>(资源状态 / 审批 / 租约实时广播)"]
        MCP["Local MCP Server<br/>(供 Codex / Claude ACP 调用)"]
    end

    subgraph Kernel["vibeone-core (VibeOneKernel)"]
        RM["ResourceManager<br/>资产 / 绑定 / 探活"]
        PE["PolicyEngine<br/>Shell 解析 + L0~L3 + 白名单 + 脱敏"]
        AG["ApprovalGate & OpsLease<br/>阻塞审批 + 限时租约"]
        VAULT["CredentialVault<br/>OS Keychain + AES-GCM"]
        SQL["V2Store (SQLite WAL)<br/>资产 / 策略 / 审计表"]
    end

    subgraph Engine["crates/remote-ssh (Pure Rust Async)"]
        POOL["SSH Session Pool<br/>russh + ProxyJump + Keepalive"]
        SFTP["SFTP Client<br/>russh-sftp (realpath / 流式读写)"]
        TUN["Port Forwarder<br/>Local / Remote / SOCKS5"]
    end

    subgraph Agents["AI 执行引擎"]
        REACT["builtin.loop.react"]
        ACP["builtin.loop.acp<br/>(Codex / Claude Code)"]
    end

    DT & CLI & PH & PLG --> API & WS_SSH & WS_EVT
    REACT -->|"builtin.tools.remote_ssh"| PE
    ACP -->|"MCP stdio/SSE (零密钥)"| MCP --> PE
    API --> RM & PE & AG
    WS_SSH --> POOL
    PE --> AG --> POOL & SFTP
    RM --> VAULT & SQL
    POOL & SFTP & TUN -->|"SSHv2 (TCP / JumpHost)"| HOST[("远程 Linux / macOS 服务器")]
```

### 2.2 AI 操控远程主机完整时序图（兼容 ReAct 与 ACP）

```mermaid
sequenceDiagram
    actor User as 开发者 (Desktop / Phone)
    participant Agent as AI Agent (ReAct 或 ACP)
    participant Bridge as Tool / Local MCP Bridge
    participant Policy as Security Policy Engine
    participant Kernel as VibeOneKernel (Approval & Lease)
    participant SSH as crates/remote-ssh (russh Pool)
    participant Remote as 远程主机 (staging-api-01)

    User->>Agent: "@staging-api-01 检查 nginx 502 并尝试重载"
    Agent->>Bridge: remote_exec(resourceId="res-01", cmd="tail -n 100 /var/log/nginx/error.log")
    Bridge->>Policy: evaluate(session, "res-01", cmd)
    Policy-->>Bridge: L0 ReadOnly (Allowed by Policy)
    Bridge->>SSH: exec(channel, cmd, timeout=30s)
    SSH->>Remote: SSH exec channel
    Remote-->>SSH: stdout + exit_code=0
    SSH->>Policy: redact_secrets(stdout) + write_audit(L0)
    Policy-->>Agent: 返回脱敏日志摘要

    Agent->>Bridge: remote_exec(resourceId="res-01", cmd="sudo nginx -t && sudo systemctl reload nginx")
    Bridge->>Policy: evaluate(session, "res-01", cmd)
    Policy-->>Bridge: L2 Privileged (Requires Approval, matched=["sudo","systemctl reload"])
    Bridge->>Kernel: request_approval(host="staging-api-01", env="staging", risk=High, cmd)
    Kernel-->>User: WS 推送 TrajectoryStep::Approval (桌面 + 手机)
    User->>Kernel: 点击「允许一次」(或签发 15m Ops Lease)
    Kernel-->>Bridge: ApprovalDecision::ApproveOnce
    Bridge->>SSH: exec(channel, cmd, timeout=30s)
    SSH->>Remote: SSH exec channel
    Remote-->>SSH: stdout + exit_code=0
    SSH->>Policy: redact_secrets(stdout) + write_audit(L2, approval_id)
    Policy-->>Agent: 返回执行结果
    Agent-->>User: 汇报 502 根因与重载验证结果
```

---

## 3. 关键技术选型与对比

### 3.1 SSH/SFTP 底层库选型：`russh`（推荐）vs `ssh2` vs 系统 `openssh` 进程

| 维度 | `russh` + `russh-sftp`（**推荐**） | `ssh2` (libssh2 C 绑定) | `openssh` (子进程封装) |
| --- | --- | --- | --- |
| **异步模型** | 原生 Tokio 异步、多 Channel 复用极轻量 | 阻塞 IO，需大量 `spawn_blocking` | 依赖外部子进程，ControlMaster 在 Windows 不可用 |
| **跨平台打包** | 100% 纯 Rust，无 OpenSSL/libssh2 C 工具链痛点 | Windows/Linux 交叉编译偶发 OpenSSL/libssh2 冲突 | Windows OpenSSH 行为差异大、密码交互极难处理 |
| **高级特性** | 原生支持多级 JumpHost (`direct-tcpip`)、PTY、SFTP、Port Forwarding、HostKey 回调 | 跳板机与端口转发实现繁琐 | 依赖系统版本，精细流控和审计难以统一 |
| **安全性与可控性** | 密钥纯内存托管、可精确拦截每条 Exec/SFTP/Forward 通道 | 可控但受 C 库内存安全影响 | 需落盘临时私钥或复杂 askpass，易泄露 |

**结论**：采用 **`russh` + `russh-keys` + `russh-sftp`** 构建独立 crate `crates/remote-ssh`，完美契合 VibeOne v2 纯 Rust 微内核与跨平台 CI/Release 体系。

### 3.2 凭据保险库选型
- **首选**：`keyring` crate（macOS Keychain / Windows Credential Manager / Linux Secret Service），存储格式为 `service="dev.vibeone.credentials"`, `account="cred:<uuid>"`。
- **无桌面密钥链环境回退（Headless Linux / CI）**：基于 `argon2` + `aes-256-gcm` 的本地加密保险库文件 `~/.vibeone/vault.enc`（权限 `0600`）。

### 3.3 Shell 命令静态分析器设计（`crates/security-policy`）
采用两阶段解析而非脆弱正则：
1. **Shell 词法与语法树拆分**：基于 Rust POSIX Shell 解析器（如 `brush-parser` 或自研轻量 POSIX lexer + AST walker）拆解简单命令、管道/连接符（`|`, `&&`, `||`, `;`, `&`）、命令替换/子 Shell（`$(...)`, `` `...` ``, `bash -c`, `eval`）与重定向目标（`>`, `>>`, `/dev/tcp/...`）。
2. **规则求值引擎**：对每个节点独立判定风险等级；动态间接执行与编码管道直接提级为 **L3 Forbidden**；整条命令风险 = `max(所有子节点风险)` 并返回结构化 `RuleHit` 列表用于审批卡片展示。

### 3.4 统一 ReAct 与 ACP（Codex / Claude Code）沙箱：Loopback MCP Bridge
- `builtin.loop.react` 直接通过 `PluginContext::list_tools()` / `call_tool()` 调用内核注册工具。
- 外部 ACP 进程（Codex / Claude Code）不走 `ReactLoopPlugin`，因此在 `vibeone-daemon` 内置轻量 **Loopback MCP Server**（`/v2/mcp/resources?session_id=...`，带会话级短令牌）：当会话挂载远程资源时自动注入 `vibeone-remote-ops` MCP，所有调用仍 100% 回到 `VibeOneKernel` 的 `PolicyEngine`、`ApprovalGate`、`CredentialVault` 与审计表。

---

## 4. 协议与数据模型设计

### 4.1 `crates/protocol/src/resource.rs` 核心结构体（草案）

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceKind {
    SshHost,
    // Reserved: DockerHost, K8sCluster, Database
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentTier {
    Dev,
    Staging,
    Prod,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiResourceMode {
    Disabled,
    ReadOnly,
    GuardedOps,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: SshAuthMethod,           // KeyFile | InlineKey | Password | SshAgent
    pub credential_ref: Option<String>,       // OS Keychain reference only
    pub jump_host_id: Option<String>,
    pub ai_username: Option<String>,
    pub ai_credential_ref: Option<String>,
    pub host_key_fingerprint: Option<String>, // SHA256 TOFU pin
    pub keepalive_secs: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceSandboxPolicy {
    pub ai_mode: AiResourceMode,
    pub allowed_paths: Vec<String>,
    pub readonly_paths: Vec<String>,
    pub denied_paths: Vec<String>,
    pub extra_allow_commands: Vec<String>,
    pub extra_deny_patterns: Vec<String>,
    pub max_exec_timeout_secs: u32,
    pub max_output_bytes: usize,
    pub max_sftp_write_bytes: usize,
    pub redact_secrets: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpsLease {
    pub id: String,
    pub resource_id: String,
    pub session_id: Option<String>,
    pub max_risk: CommandRiskTier,
    pub allowed_paths: Vec<String>,
    pub allowed_commands: Vec<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub revoked_at: Option<i64>,
    pub reason: String,
}
```

### 4.2 `DaemonEventKind` 新增实时事件
- `ResourceSaved { resource: ExternalResourceSummary }`
- `ResourceDeleted { resource_id: String }`
- `ResourceHealthUpdated { resource_id: String, status: HostStatus, metrics: Option<HostMetricsSnapshot> }`
- `OpsLeaseChanged { leases: Vec<OpsLease> }`
- `RemoteAuditAppended { entry: RemoteAuditEntry }`
- 向后兼容扩展 `TrajectoryStep::Approval`（新增可选 `context: Option<ApprovalContext>`）。

### 4.3 SQLite v2 Schema 扩展（`crates/core/src/store.rs`）

```sql
CREATE TABLE IF NOT EXISTS external_resources (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    group_name TEXT NOT NULL DEFAULT '默认分组',
    env TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    config_json TEXT NOT NULL,
    policy_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_resource_bindings (
    project_id TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    default_remote_dir TEXT NOT NULL DEFAULT '',
    ai_enabled INTEGER NOT NULL DEFAULT 0,
    policy_override_json TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, resource_id)
);

CREATE TABLE IF NOT EXISTS ops_leases (
    id TEXT PRIMARY KEY,
    resource_id TEXT NOT NULL,
    session_id TEXT,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS remote_audit_logs (
    id TEXT PRIMARY KEY,
    timestamp INTEGER NOT NULL,
    actor TEXT NOT NULL,
    session_id TEXT,
    turn_id TEXT,
    approval_id TEXT,
    lease_id TEXT,
    resource_id TEXT NOT NULL,
    host_alias TEXT NOT NULL,
    env TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    risk_tier TEXT NOT NULL,
    decision TEXT NOT NULL,
    exit_code INTEGER,
    duration_ms INTEGER NOT NULL,
    output_summary TEXT,
    output_sha256 TEXT
);
CREATE INDEX IF NOT EXISTS idx_remote_audit_res_ts ON remote_audit_logs(resource_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_remote_audit_session ON remote_audit_logs(session_id, timestamp DESC);
```

---

## 5. Daemon API 与 WebSocket 协议规划

### 5.1 REST 端点（受 Bearer Token 鉴权中间件保护）
| 路由 | 方法 | 作用 |
| --- | --- | --- |
| `/v2/resources` | `GET` / `POST` | 列出外部资源（脱敏摘要）/ 新建或更新主机（密钥同步入 Keychain） |
| `/v2/resources/{id}` | `DELETE` | 删除主机并清理对应 Keychain 凭据与活跃连接 |
| `/v2/resources/import-ssh-config` | `POST` | 解析 `~/.ssh/config` 返回待导入预览列表 |
| `/v2/resources/{id}/test` | `POST` | 测试连通性、返回延迟、OS 信息与 Host Key 指纹（TOFU） |
| `/v2/resources/{id}/trust-host-key` | `POST` | 显式信任指定主机的 SHA256 公钥指纹 |
| `/v2/resources/{id}/metrics` | `GET` | 获取 CPU/内存/磁盘/负载/Uptime 采样快照 |
| `/v2/resources/{id}/policy/dry-run` | `POST` | 策略演练：输入命令/路径返回 L0~L3 判定与命中规则 |
| `/v2/resources/{id}/sftp/list` | `GET` | 列出远端目录内容 |
| `/v2/resources/{id}/sftp/read` | `GET` | 读取远端文本文件 |
| `/v2/resources/{id}/sftp/write` | `PUT` | 写入远端文本文件（带自动备份与 Diff 预览） |
| `/v2/resources/{id}/sftp/upload` & `download` | `POST` / `GET` | 流式大文件上传与下载 |
| `/v2/projects/{pid}/resources` | `GET` / `PUT` | 查看与配置项目绑定的外部资源 |
| `/v2/leases` & `/v2/leases/{id}/revoke` | `GET` / `POST` | 签发、查询、吊销 Ops Lease（含 `/v2/leases/revoke-all` 熔断开关） |
| `/v2/audit/remote` | `GET` | 分页筛选查询远程审计日志与导出 |

### 5.2 SSH 交互终端 WebSocket（`/v2/resources/{id}/ssh/ws`）
直接复用 `crates/daemon/src/terminal_ws.rs` 现有二进制 + JSON 控制帧协议（`Message::Binary` 传输 PTY 字节流，`{"type":"resize","cols":120,"rows":36}` 与 `{"type":"input","data":"..."}`），让前端 xterm.js 零额外原生依赖直连远程 SSH PTY。

---

## 6. AI 工具契约设计（`builtin.tools.remote_ssh` + Local MCP）

| 工具名 | 参数 | 默认风险 | 说明 |
| --- | --- | --- | --- |
| `remote_host_list` | `project_only?: bool` | L0 | 列出当前会话可见的已挂载主机别名、环境、允许路径与 AI 模式 |
| `remote_metrics` | `resource_id` | L0 | 采集 CPU、内存、磁盘、负载、Uptime 与关键进程 Top5 |
| `remote_sftp_list` | `resource_id, path` | L0 | 列出白名单内远端目录 |
| `remote_sftp_read` | `resource_id, path, start_line?, end_line?` | L0 | 分页安全读取远端文件（拦截敏感路径并脱敏） |
| `remote_sftp_write` | `resource_id, path, content, reason` | L1/L2 | 写入白名单内文件，写前生成 Diff 与备份，按环境触发审批 |
| `remote_exec` | `resource_id, command, cwd?, timeout_secs?, reason` | 动态 L0~L3 | 经 Shell 解析器分级、白名单校验、审批/Lease 门控后执行并脱敏返回 |
| `remote_service_inspect` | `resource_id, kind: "docker" \| "systemd", name?` | L0 | 结构化只读查询容器或 systemd 服务状态与近期日志 |

---

## 7. 前端与插件交互落地要点
- 复用 `apps/desktop/src/styles/globals.css` 语义双主题 Token；`prod` 环境使用红色徽章强提示。
- 终端复用 `@xterm/xterm` + `@xterm/addon-fit`；远程文件树复用 `@pierre/trees`；编辑与 Diff 复用 `@codemirror/*` 与 `@pierre/diffs`；AI 审批复用并扩展 `ApprovalInlineCard.tsx`。
