# VibeOne 远程机器维护与 AI 受控运维：PRD 与整体解决方案

English version: [prd-and-solution.en.md](./prd-and-solution.en.md)

> 本文档面向 `VibeOne`（v2 Rust 微内核 + 桌面/CLI/手机多端）与 `VibeOnePlugin` 双仓协作规划，作为「远程机器维护 → AI 受控运维 → 需求发布流水线」演进体系的产品基线与安全设计规范。

---

## 1. 背景与战略定位

### 1.1 为什么做这件事？
当前 VibeOne 已具备完善的**本地代码工作区**能力（多项目空间、ReAct/ACP 多 Agent 协作、文件浏览、Git 变更、本地 PTY 终端、手机远程审批）。但在真实的研发全生命周期中，代码之外紧接着就是**环境维护、日志排查、服务部署与线上发布**：
- **人工侧痛点**：开发者往往需要在 VibeOne（写代码/对话）与 HexHub / Termius / FinalShell（SSH 终端、SFTP、服务器监控）之间来回切换，资产与项目脱节。
- **AI 侧痛点**：当需要让 AI 协助排查测试/预发环境日志、检查容器状态或执行灰度发布时，缺乏统一、安全、可审计的远程通道；直接让本地 Agent 调用本机 `ssh` 命令存在**密钥暴露、误删生产数据、无审批裸奔、跨环境越权**等极高风险。

### 1.2 核心定位：把远程机器抽象为「外部资源（External Resource）」
我们不把 SSH 做成一个孤立的“终端小工具”，而是从一开始就在 VibeOne 内核引入一等公民抽象 —— **外部资源（External Resource）**：
- **本期重点**：`ssh_host`（远程 Linux/macOS 服务器），提供类 **HexHub** 的现代化桌面维护体验，同时以受控工具形态暴露给 AI。
- **后续演进**：同一套资源注册、项目绑定、凭据保险库、权限策略与审计框架，可直接承接 `docker_host`、`k8s_cluster`、`database`、`ci_runner`、`cloud_env` 等外部资源，为**自动化需求发布（Release）与 AIOps** 奠定底座。

---

## 2. 目标用户与核心场景

| 角色 / 场景 | 典型诉求 | 核心价值 |
| --- | --- | --- |
| **全栈 / 后端开发者（日常维护）** | 添加多台开发/测试/生产服务器，快速 SSH 登录、SFTP 传文件、改配置、看 CPU/内存/容器日志 | 在 VibeOne 内获得类 HexHub 的高颜值、零切换一站式服务器维护体验 |
| **研发 + AI 协作排障（AI Ops）** | 在项目会话中 `@host:staging-api-01`，让 AI 查 Nginx/应用日志、定位报错、对比配置并给出修复方案 | AI 通过受控通道只读探测、提出变更计划，关键动作经人工（含手机端）审批后执行 |
| **发布负责人（面向未来发布）** | 将项目与 `staging`/`prod` 主机绑定，开启限时「发布窗口」让发布 Agent 按 Runbook 灰度构建、重启与健康检查 | 具备明确环境边界、临时租约、命令沙箱与完整操作审计，防止“失控自动化” |

---

## 3. 产品需求文档（PRD）

### 3.1 信息架构与入口规划
1. **全局入口（最左侧 `ActivityRail`）**：新增「**资源 / 主机（Resources）**」图标入口，点击进入全局服务器资产中心（类 HexHub 主视图：左侧分组主机树 + 右侧多标签 SSH/SFTP/监控/策略工作台）。
2. **项目级绑定（`Project Space`）**：每个工程项目可关联 0~N 台远程主机，并标注其在该项目中的环境角色（`dev` / `staging` / `prod`）与默认部署路径（如 `/srv/apps/vibeone`）。
3. **对话与上下文联动（`Chat` + `ContextWorkbench`）**：
   - 输入框支持 `@host:<别名>` 或从右侧工作区面板直接打开「远程终端 / SFTP」标签页。
   - 会话顶部状态条清晰显示**当前挂载的外部资源数量、最高环境等级（如 `PROD` 红色警示徽章）及 AI 远程权限档位**。
4. **多端联动（Desktop / CLI / Phone）**：
   - 手机远程控制端（已有配对与审批体系）可接收远程主机高危命令审批推送，支持查看目标主机、环境等级、待执行命令及风险原因，一键「允许一次 / 拒绝」。

### 3.2 功能需求清单（按优先级分级）

#### P0（MVP 必做：资产 + SSH/SFTP 基础维护 + 安全基座）
| 模块 | 功能点 | 详细说明 |
| --- | --- | --- |
| **主机资产管理** | 增删改查与分组 | 支持主机名、别名、IP/域名、端口、用户名、分组文件夹、环境标签（`dev`/`staging`/`prod`）、备注 |
| | 多种认证方式 | 支持 SSH 私钥文件（带 passphrase）、粘贴私钥（加密入库）、`ssh-agent` 认证、密码认证（加密入库） |
| | 跳板机（Jump Host） | 支持单级/多级跳板机引用（直接选择资产库中的另一台主机作为 Bastion） |
| | `~/.ssh/config` 导入 | 一键解析本机 SSH 配置并预览批量导入，自动识别 Host/User/Port/IdentityFile/ProxyJump |
| | Host Key 校验（TOFU） | 首次连接展示服务器公钥指纹（SHA256）供确认，后续变更强制弹窗阻断防中间人攻击 |
| **类 HexHub 终端** | 多标签 SSH 终端 | 基于 xterm.js + Rust 原生 SSH PTY WebSocket，支持多主机并发、标签切换、自动重连、搜索、字号与主题同步 |
| | 常用快捷命令（Snippets） | 支持按全局/项目/主机保存常用运维片段，一键发送到当前终端（支持参数占位符） |
| **SFTP 文件管理** | 目录浏览与基础操作 | 类本地文件树/列表视图、路径面包屑、权限/大小/修改时间、新建/重命名/删除/拖拽上传/下载 |
| | 在线代码编辑 | 复用 VibeOne 现有 CodeMirror 6 编辑器直接打开/修改远程文本配置（保存前展示 Diff 确认） |
| **AI 外部资源接入** | 显式资源挂载 | 会话或项目可挂载指定远程主机；未挂载主机对 AI 完全不可见 |
| | AI 远程工具集 | 提供标准化工具：`remote_host_list`、`remote_exec`、`remote_sftp_list`、`remote_sftp_read`、`remote_sftp_write`、`remote_metrics`、`remote_service_inspect` |
| **五层安全沙箱与审批** | 凭据隔离 + 策略引擎 + 阻塞审批 + 审计 | 详见第 4 章，P0 必须完整落地所有硬性安全边界，不可后置 |

#### P1（体验完善：类 HexHub 进阶维护 + 运维效率）
- **实时主机状态监控面板**：通过轻量只读采样展示 CPU、内存、Swap、磁盘挂载点使用率、网络吞吐、系统负载与运行时间（Uptime）。
- **Docker / Systemd 可视化视图**：类 HexHub 容器/服务面板，查看容器列表、状态、实时日志、一键启停/重启、进入容器 Shell（同样受沙箱与审批约束）。
- **多机命令广播（Broadcast）**：人工在多个已选中的非生产或二次确认后的生产终端同步下发命令。
- **SSH 隧道（Port Forwarding）**：支持本地转发（`-L`）、远程转发（`-R`）与动态 SOCKS5（`-D`）。
- **发布窗口 / 运维租约（Ops Lease）**：针对单次发布任务为指定 Agent 签发限时、限目录、限动作范围的临时授权，倒计时结束自动回收，支持一键紧急吊销（Kill Switch）。
- **审计日志中心**：按主机/会话/时间/风险等级筛选查看历史命令、SFTP 变更与审批记录，支持导出 JSON/CSV。

#### P2（面向未来：需求发布流水线与资源生态扩展）
- **可编排发布 Runbook / Skill**：结合 VibeOne 的 `.agents/skills`，支持声明式发布步骤（构建 → 上传制品 → 备份旧版 → 滚动重启 → 健康检查 → 失败自动回滚）。
- **多 Agent 协作发布**：项目群组中「开发 Agent + 运维 Agent + 审查 Agent」协同完成从 PR 合并到灰度验证。
- **多资源类型扩展**：复用同一套外部资源协议扩展 K8s Cluster、PostgreSQL/MySQL/Redis、对象存储等。

---

## 4. 核心安全设计：五层纵深防御沙箱与权限机制

> **核心原则**：与本地代码目录不同，远程机器可能承载线上核心业务与敏感数据。任何依赖“LLM 自觉遵守 Prompt 提示词”的安全设计都是不可靠的。所有安全约束必须在 **Rust 内核与 Daemon 层以确定性代码强制执行**，AI 无法绕过。

```mermaid
flowchart TB
    AI["AI Agent (ReAct / ACP Codex / Claude)"] -->|"仅携带 resourceId + 结构化参数"| L1["第 1 层：作用域与资源可见性检查<br/>(仅访问当前会话/项目显式绑定的主机)"]
    L1 --> L2["第 2 层：静态命令 AST 解析 & 路径沙箱<br/>(拆解管道/子Shell/重定向 · 命中 L0~L3 分级 · SFTP 白名单)"]
    L2 -->|"L3 禁止/硬熔断"| BLOCK["立即拒绝并记录安全告警"]
    L2 -->|"L0 只读（策略允许）"| EXEC["第 4 层：Rust 凭据保险库 & SSH 执行器<br/>(OS Keychain 取密钥 · AI 零接触凭据 · 超时/输出限流)"]
    L2 -->|"L1 / L2 需审批"| L3["第 3 层：跨端审批门控 & Ops Lease 检查<br/>(Desktop / Phone 审批卡片 · Prod 强制人工确认)"]
    L3 -->|"批准 / 有效 Lease"| EXEC
    L3 -->|"拒绝 / 超时"| DENY["返回拒绝原因给 AI"]
    EXEC --> REDACT["第 5 层：输出脱敏 + 不可篡改审计日志<br/>(Secret 掩码 · SQLite 审计落盘 · 远端最小权限账号)"]
    REDACT -->|"仅返回脱敏摘要与退出码"| AI
```

### 第 1 层：凭据与密钥完全隔离（Zero-Secret-to-LLM）
1. **安全存储**：SSH 密码、私钥正文、Passphrase 严禁明文存入 SQLite 或配置文件，统一通过操作系统原生密钥链（macOS Keychain / Windows Credential Manager / Linux Secret Service）保存，仅在 SQLite 中保存 `credential_ref` 引用 ID。
2. **零暴露给 AI**：暴露给 AI 的资源元数据仅包含 `resourceId`、`alias`、`env`、`tags`、`allowedPaths`、`capabilities`，不包含真实密码、私钥路径或 Passphrase。
3. **输出实时脱敏（Secret Redaction）**：远程命令输出返回给 AI 前，内核强制经过脱敏过滤器，自动掩码常见密钥/Token/环境变量（如 `PRIVATE KEY`、`AWS_SECRET`、`Bearer `、`.env` 中的 `PASSWORD=` / `SECRET=` 等）。

### 第 2 层：资产作用域与环境隔离（Scope & Environment Ceiling）
1. **默认不可见（Default Deny）**：主机添加到全局资产库后，AI 默认无权访问；必须显式绑定到项目并在会话中显式挂载。
2. **环境安全天花板（Environment Ceiling）**：每台主机强制标注环境等级，环境等级决定了不可被全局设置越过的安全上限：

| 环境等级 | 视觉标识 | 默认 AI 模式 | 是否允许自动执行 L1 写操作 | 是否允许 `full_access` 跳过 L2 审批 |
| --- | --- | --- | --- | --- |
| `dev`（开发） | 蓝色 | `guarded_ops` | 允许（限 `allowed_paths` 内） | 仅在显式开启时允许 |
| `staging`（测试/预发） | 琥珀色 | `guarded_ops` | 仅限有效 Ops Lease 内 | **禁止**（L2 必须审批） |
| `prod`（生产） | 红色 | `read_only` | **永久禁止** | **永久禁止（硬编码红线）** |

### 第 3 层：命令与路径静态沙箱引擎（Policy & Sandbox Engine）

#### 3.1 Shell 命令解析与四级风险判定
AI 调用 `remote_exec` 时禁止简单前缀匹配。内核内置 POSIX Shell 词法/语法拆分器，提取所有子命令、管道段、重定向目标与子 Shell，取**最高风险等级**作为整条命令的最终判定：

| 风险等级 | 定义 | 典型命令示例 | 默认处理策略 |
| --- | --- | --- | --- |
| **L0 `ReadOnly`** | 无副作用的状态探测与日志查看 | `ls`, `cat`（非敏感路径）, `head`, `tail`, `grep`, `ps`, `df`, `free`, `uptime`, `docker ps`, `docker logs`, `systemctl status`, `ss -tlnp` | 允许自动放行（或按策略询问） |
| **L1 `ScopedWrite`** | 仅影响预设工作目录（`allowed_paths`）的文件或构建动作 | 在 `/srv/apps/demo` 内写入配置、解压制品、执行 `npm run build` / `mkdir` / `cp` | `dev` 可按策略/Lease 放行；`staging`/`prod` 必须人工审批 |
| **L2 `Privileged / Ops`** | 影响服务进程、容器、网络、包管理或超出 `allowed_paths` 的变更 | `systemctl restart/stop`, `docker restart/rm/up`, `nginx -s reload`, `kill`, `apt`/`yum`, `chmod`/`chown`, `sudo ...`, 未知脚本执行 | **一律阻塞触发跨端审批卡片**（展示命令、主机、环境、风险说明与建议回滚命令） |
| **L3 `Forbidden`（硬熔断）** | 破坏性、提权逃逸、持久化后门或反审计命令 | `rm -rf /` 或 `/*`、`mkfs`、`dd of=/dev/`、修改 `/etc/ssh/sshd_config` 或 `authorized_keys`、读取 `/etc/shadow` / `~/.ssh/id_*`、反弹 Shell、`curl ... \| sh`、Base64 管道解码执行、清空 `history`/系统日志 | **内核直接硬拒绝（不允许审批绕过）**，立即写入高危安全审计事件并弹窗告警 |

#### 3.2 SFTP 与文件操作沙箱
- **路径白名单（`allowed_paths`）**：按主机配置可读写目录与只读目录，默认硬拒绝 `/etc/ssh`、`/etc/shadow`、`~/.ssh` 等敏感路径。
- **远端真实路径规范化**：写操作前通过 SFTP `realpath` 解析符号链接，杜绝软链逃逸。
- **大小与备份保护**：单次写入默认 ≤ 5MB；覆写已存在文件前自动留存旧版本备份，便于展示 Diff 与一键回滚。

#### 3.3 资源配额与熔断保护
- 单次执行超时默认 30s（发布类命令最高 300s），超时自动中止 Channel。
- stdout/stderr 超过阈值（默认 128KB）自动截断头尾并提示偏移量。
- 单主机 AI 并发执行槽默认 ≤ 2，防止死循环引发命令风暴。

### 第 4 层：跨端审批门控与临时运维租约（Ops Lease）
1. **复用 VibeOne 原生审批流**：沿用 `VibeOneKernel` 的 `PendingApproval` + `oneshot` 通道与 `TrajectoryStep::Approval`，扩展结构化上下文（`hostAlias`、`env`、`riskLevel`、`matchedRules`、`targetPaths`、`rollbackHint`），桌面端与手机端实时同步弹窗。
2. **临时租约替代无限期“始终允许”**：远程主机不提供无限期 `ApproveAlways`，改用带有效期（如 15 分钟）、限定主机/目录/命令集的 **Ops Lease**；顶栏常驻倒计时与「一键吊销并终止活跃 AI SSH 通道（Kill Switch）」。

### 第 5 层：远端最小权限实践 + 不可篡改审计
1. **人工/AI 账号分离**：主机配置支持单独指定 AI 专用受限账号（如 `vibeone-ai`），客户端提供一键生成远端初始化脚本（低权限账号 + 指定目录权限 + 受限 `sudoers` 白名单）。
2. **全链路审计**：所有远程操作（`actor: human | ai`、关联 `session_id` / `turn_id` / `approval_id` / `lease_id`）均持久化到本地 SQLite 审计表，支持筛选回放与导出。

---

## 5. 非功能性需求

| 维度 | 指标与约束 |
| --- | --- |
| **连接稳定性** | SSH 连接池支持 Keepalive（默认 15s）、断线检测与一键重连、进程退出优雅释放所有 Channel |
| **交互性能** | 终端高吞吐输出帧批处理，UI 保持 60fps；SFTP 大文件流式分块传输支持进度与取消 |
| **隐私与本地优先** | 资产配置与审计日志保存在本机 `~/.vibeone/`（权限 `0600`），密钥仅存于 OS Keychain |
| **国际化（i18n）** | 新增 UI 文案、错误提示与文档遵循中英文双语同步维护 |
| **跨平台兼容** | 核心 SSH/SFTP/Policy 层 100% 纯 Rust 实现，支持 macOS / Linux / Windows，无外部 `ssh` 二进制强依赖 |
