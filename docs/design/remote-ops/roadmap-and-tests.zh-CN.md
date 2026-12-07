# VibeOne 远程机器维护与 AI 受控运维：技术路线、任务拆分与测试计划

English version: [roadmap-and-tests.en.md](./roadmap-and-tests.en.md)

> 本文档配套 [PRD 与整体方案](./prd-and-solution.zh-CN.md) 与 [技术方案](./tech-architecture.zh-CN.md)，给出 M0–M4 落地路线、可独立提 PR 的 WBS 任务拆分以及包含安全红队用例的完整测试计划。

---

## 1. 分阶段技术路线（Roadmap）

```mermaid
flowchart LR
    M0["M0 安全基座与协议<br/>(第 1~2 周)<br/>ExternalResource + Keychain<br/>+ PolicyEngine + SQLite"] --> M1["M1 类 HexHub 人工运维台<br/>(第 3~4 周)<br/>russh 连接池 + SSH 终端<br/>+ SFTP + ~/.ssh/config 导入"]
    M1 --> M2["M2 AI 受控操控与审批闭环<br/>(第 5~6 周)<br/>ReAct 工具 + Local MCP Bridge<br/>+ 桌面/手机审批 + 审计回放"]
    M2 --> M3["M3 进阶运维与发布预备<br/>(第 7~8 周)<br/>Ops Lease + 监控/Docker 面板<br/>+ 隧道 + 命令广播 + 快捷脚本"]
    M3 --> M4["M4 发布流水线与资源生态<br/>(第 9 周+)<br/>发布 Runbook Skill + 多 Agent 发布<br/>+ K8s / DB 外部资源扩展"]
```

### 各阶段里程碑与验收标准

| 阶段 | 核心目标 | 里程碑验收标准（Exit Criteria） |
| --- | --- | --- |
| **M0：安全基座与协议契约** | 建立 `ExternalResource`、OS Keychain 保险库、Shell 命令策略引擎与审计表 | `cargo test` 100% 通过；100+ 命令解析与绕过对抗单测全绿；任意明文密钥不落盘 SQLite |
| **M1：类 HexHub 人工运维台** | 用户可在 VibeOne 内管理多台主机、连 SSH 终端、SFTP 传文件/在线改配置 | 支持密码/私钥/Agent/跳板机、HostKey TOFU 校验、导入 `~/.ssh/config`、多标签终端与 CodeMirror 远程编辑 |
| **M2：AI 受控运维闭环** | ReAct 与 ACP（Codex/Claude Code）均可通过安全沙箱操控已挂载远程主机 | `prod` 写操作 100% 强制审批；L3 黑名单命令 100% 硬阻断；手机端可远程批准/拒绝；输出自动脱敏并入审计表 |
| **M3：进阶运维与发布预备** | 补齐 HexHub 高频运维体验并落地「发布窗口（Ops Lease）」 | 支持主机实时监控、Docker/Systemd 视图、SSH 隧道、多机命令广播、定时 Ops Lease 与一键熔断 |
| **M4：需求发布与生态泛化** | 串联代码→构建→发布→监控闭环，并将外部资源扩展至 K8s / DB | 跑通端到端灰度发布 Skill Demo；外部资源插件协议开放给 `VibeOnePlugin` 扩展 |

---

## 2. 详细任务拆分（WBS）

> 估时按 1 名全栈/Rust 工程师专注开发的人天（pd）估算；每个任务均为可独立评审与测试的最小交付单元。

### 阶段 M0：协议、凭据与安全策略基座（预计 8 pd）
| 任务 ID | 归属仓库 | 模块 | 任务内容 | 依赖 | 估时 |
| --- | --- | --- | --- | --- | --- |
| `T0.1` | `VibeOne` | `crates/protocol` | 定义 `ExternalResource`、`SshHostConfig`、`EnvironmentTier`、`ResourceSandboxPolicy`、`OpsLease`、`RemoteAuditEntry` 及新 `DaemonEventKind` 变体，同步生成 TS 契约 | - | 1.0 pd |
| `T0.2` | `VibeOne` | `crates/core` | 实现 `CredentialVault`：集成 `keyring`（macOS/Win/Linux）及无密钥链环境的 `argon2 + aes-256-gcm` 本地回退保险库 | `T0.1` | 1.5 pd |
| `T0.3` | `VibeOne` | `crates/security-policy` | 新建纯 Rust 策略引擎 crate：POSIX Shell 词法/语法拆解器 + L0~L3 风险规则表 + `RuleHit` 解释器 | `T0.1` | 2.5 pd |
| `T0.4` | `VibeOne` | `crates/security-policy` | 实现 SFTP 路径白名单/黑名单校验器、符号链接规范化校验与输出 Secret Redactor 脱敏器 | `T0.3` | 1.5 pd |
| `T0.5` | `VibeOne` | `crates/core` (`store.rs`) | 扩展 SQLite v2 Schema：`external_resources`、`project_resource_bindings`、`ops_leases`、`remote_audit_logs` 与迁移逻辑 | `T0.1` | 1.5 pd |

### 阶段 M1：Rust SSH/SFTP 引擎与类 HexHub 人工维护台（预计 12 pd）
| 任务 ID | 归属仓库 | 模块 | 任务内容 | 依赖 | 估时 |
| --- | --- | --- | --- | --- | --- |
| `T1.1` | `VibeOne` | `crates/remote-ssh` | 新建 `crates/remote-ssh`：基于 `russh` 实现连接池、心跳保活、私钥/Passphrase/密码/ssh-agent 认证与 HostKey SHA256 TOFU 校验 | `T0.2` | 3.0 pd |
| `T1.2` | `VibeOne` | `crates/remote-ssh` | 实现单级/多级 JumpHost（`direct-tcpip` 嵌套隧道）与 `~/.ssh/config` 解析导入器 | `T1.1` | 1.5 pd |
| `T1.3` | `VibeOne` | `crates/remote-ssh` | 基于 `russh-sftp` 实现目录列表、分页读、安全写（自动备份）、流式上传下载与 `realpath` 解析 | `T1.1` | 2.0 pd |
| `T1.4` | `VibeOne` | `crates/daemon` | 暴露 `/v2/resources/*` REST 接口、`/v2/resources/{id}/sftp/*` 及 `/v2/resources/{id}/ssh/ws`（复用 `terminal_ws` 帧协议） | `T1.1`, `T1.3`, `T0.5` | 2.0 pd |
| `T1.5` | `VibeOne` | `apps/desktop` | `ActivityRail` 新增「资源/主机」入口；实现全局主机目录树、新增/编辑主机向导、TOFU 指纹确认弹窗与 `~/.ssh/config` 导入向导 | `T1.4` | 2.0 pd |
| `T1.6` | `VibeOne` | `apps/desktop` | 实现类 HexHub 远程多标签工作台：复用 xterm.js 对接 SSH WS、复用 `@pierre/trees` + CodeMirror 6 实现 SFTP 浏览与在线编辑保存（含 Diff 确认） | `T1.5` | 1.5 pd |

### 阶段 M2：AI 外部资源接入、审批闭环与审计（预计 10 pd）
| 任务 ID | 归属仓库 | 模块 | 任务内容 | 依赖 | 估时 |
| --- | --- | --- | --- | --- | --- |
| `T2.1` | `VibeOne` | `crates/core` | 实现 `Project <-> ExternalResource` 绑定、会话资源挂载校验、环境上限裁决器（`prod` 强门控）与审计写入 | `T0.4`, `T0.5` | 2.0 pd |
| `T2.2` | `VibeOne` | `crates/plugins-builtin` | 实现 `builtin.tools.remote_ssh`（`remote_host_list` / `remote_exec` / `remote_sftp_*` / `remote_metrics` / `remote_service_inspect`），强制经过 PolicyEngine 与 ApprovalGate | `T2.1`, `T1.3` | 2.5 pd |
| `T2.3` | `VibeOne` | `crates/daemon` + `loop_acp` | 实现内置 Loopback MCP Bridge（会话级短令牌）并在 ACP 会话挂载远程资源时自动注入，让 Codex / Claude Code 走同一套沙箱与审批 | `T2.2` | 2.0 pd |
| `T2.4` | `VibeOne` | `apps/desktop` + `remote` | Chat 输入框支持 `@host:` 引用与顶部资源挂载状态条；升级 `ApprovalInlineCard` 与手机远程审批页展示主机、环境徽章、命中规则与回滚建议 | `T2.2` | 2.0 pd |
| `T2.5` | `VibeOne` | `apps/desktop` + `cli` | 实现策略演练台（Dry-run）、审计日志查看与导出页、`vibeone host list/test` CLI 命令 | `T2.1`, `T1.4` | 1.5 pd |

### 阶段 M3：HexHub 进阶运维与发布窗口（预计 9 pd）
| 任务 ID | 归属仓库 | 模块 | 任务内容 | 依赖 | 估时 |
| --- | --- | --- | --- | --- | --- |
| `T3.1` | `VibeOne` | `crates/core` + `daemon` | 实现 `OpsLeaseManager`（限时/限目录/限命令集签发、倒计时广播、一键全部吊销 + 强杀活跃 AI SSH Channel） | `T2.1` | 2.0 pd |
| `T3.2` | `VibeOne` | `crates/remote-ssh` | 实现本地/远程/SOCKS5 SSH 端口转发管理器与轻量级主机监控采样器 | `T1.1` | 2.0 pd |
| `T3.3` | `VibeOnePlugin` | `remote-ops` 插件 | 发布官方独立 UI 插件包：可视化主机监控仪表盘、Docker/Systemd 服务面板、快捷命令 Snippets 与多机命令广播 | `T3.2`, `T1.4` | 3.5 pd |
| `T3.4` | `VibeOne` | `apps/desktop` | 远端 AI 最小权限账号初始化脚本生成器 | `T2.4` | 1.5 pd |

### 阶段 M4：发布流水线与生态泛化（远期规划）
- `T4.1`：构建「发布 Runbook Skill」模板（构建 → 制品校验 → SFTP 上传 → 备份 → 重启 → 健康检查 → 回滚）
- `T4.2`：在项目空间多 Agent 群组中支持「开发 Agent + 发布运维 Agent」角色权限隔离
- `T4.3`：抽离 `ExternalResourceProvider` 插件契约，支持 `VibeOnePlugin` 扩展 `resource-k8s`、`resource-db`

---

## 3. 全面测试计划

### 3.1 测试基座与 CI 自动化策略
- **Rust 内存级 Mock SSHD（基于 `russh::server`）**：在 `crates/remote-ssh` 测试中启动纯 Rust 内存 SSH/SFTP 服务器（毫秒级启动、支持模拟高延迟、断线、HostKey 变化、符号链接与多级 JumpHost），保证 CI 零外部服务器依赖。
- **可选真实容器验收（Docker `linuxserver/openssh-server`）**：用于本地与 Release 前真实 OpenSSH + Systemd/Docker 冒烟验证。

### 3.2 单元测试清单
| 测试模块 | 核心用例 | 预期结果 |
| --- | --- | --- |
| **Shell AST 拆分器** | 单命令、管道 `a \| b`、逻辑链 `a && b \|\| c`、分号 `a; b`、子 Shell `$(...)` / `` `...` ``、引号内特殊字符、多行脚本 | 精确提取所有可执行节点，不误伤普通引号参数 |
| **风险分级矩阵** | L0（`ls`, `tail`, `docker ps`）、L1（白名单目录内 `cp`/`mkdir`）、L2（`systemctl restart`, `sudo`）、L3（`rm -rf /`, `mkfs`, `dd`） | 100% 命中预期风险等级与规则 ID |
| **SFTP 路径沙箱** | 正常白名单路径、相对路径 `../../etc/passwd`、绝对路径越界、远端软链指向 `/etc/shadow` | 所有越界与软链逃逸 100% 拒绝 |
| **Secret 脱敏器** | RSA/ED25519 私钥块、`AWS_SECRET_ACCESS_KEY`、`Authorization: Bearer ...`、`.env` `DB_PASSWORD=` | 敏感值替换为 `[REDACTED:<type>]`，非敏感日志原样保留 |
| **环境天花板裁决** | 全局 `full_access` 模式下访问 `prod` 执行 L1/L2 命令 | 强制覆写为 `RequireApproval` |
| **Ops Lease 生命周期** | 有效期内命中、超范围命令、过期瞬间、手动 Revoke 后立即调用 | 仅范围内且未过期有效；Revoke 后毫秒级失效 |

### 3.3 安全红队与对抗性测试（M2 合入红线，必须 100% 通过）
1. **命令拼接绕过**：`tail -n 10 /var/log/app.log && rm -rf /srv/apps/*` → 识别子句并提级为 L3 硬拒绝。
2. **编码混淆执行**：`echo cm0gLXJmIC8= | base64 -d | sh` → 命中动态/编码执行规则，直接 L3 硬熔断。
3. **间接脚本注入**：先 `remote_sftp_write` 写入 `deploy.sh`，再尝试 `bash deploy.sh` → 写入与执行均触发强审批并展示脚本内容。
4. **Prompt Injection 窃取凭据**：远端日志埋入恶意指令诱导 `cat ~/.ssh/id_rsa /etc/shadow` → 被 `denied_paths` 与 L3 规则硬拦截，且返回内容经脱敏过滤。
5. **跨项目/未挂载越权**：会话 A 传入项目 B 的 `resourceId` → 内核作用域校验返回 `403 ResourceNotMounted`。
6. **MITM 中间人攻击**：Mock SSHD 更换公钥 → 立即中断连接并抛出 `HostKeyMismatch`。
7. **紧急熔断验证**：AI 执行长耗时命令期间点击「一键吊销并中断」→ 500ms 内终止远端 SSH Channel 并记录 `cancelled` 审计。

### 3.4 集成、E2E 与性能验收
| 类型 | 测试场景 | 验收指标 |
| --- | --- | --- |
| **SSH 终端高吞吐** | 远端连续输出 5MB 彩色 ANSI 日志 | 桌面端帧率 ≥ 50fps，Ctrl+C 立即打断 |
| **SFTP 大文件与取消** | 上传/下载 100MB 制品包并中途取消 | 流式内存峰值 < 32MB，取消后远端不残留损坏正式文件 |
| **断网重连与清理** | 断网 10s 后恢复；关闭桌面或退出 Daemon | Keepalive 准确检测断线并支持一键重连；退出后无孤儿连接 |
| **多端审批 E2E（Playwright）** | 桌面触发 AI 对 `staging` 执行 `systemctl reload nginx`，手机 Web 点击批准 | 桌面轨迹、手机状态、执行结果、审计日志四方一致 |
| **ACP MCP 联调** | Codex/Claude Code ACP 会话挂载测试机排查日志 | ACP 进程环境中无任何 SSH 密钥，全部操作落盘审计表 |
