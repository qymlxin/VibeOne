# 远程机器维护与 AI 受控运维（设计评审包）

English version: [README.en.md](./README.en.md)

本目录包含 VibeOne「远程机器维护（类 HexHub）+ AI 外部资源受控运维 + 面向后续发布/运维的五层安全沙箱」完整设计文档与可交互原型，供团队评审，当前分支**不包含任何业务源码实现**。

## 交互式原型（零依赖，直接用浏览器打开）

- 原型文件：[../../design-demos/remote-ops.html](../../design-demos/remote-ops.html)
- 预览方式：直接在浏览器打开该 HTML 文件（支持亮/暗主题切换），或运行 `python3 -m http.server 8080 -d docs/design-demos` 后访问 `http://127.0.0.1:8080/remote-ops.html`。
- 原型覆盖：多主机资产树（`prod`/`staging`/`dev`）、添加主机与 TOFU 指纹校验弹窗、SSH 终端与快捷命令、SFTP 目录与 AI 沙箱路径边界、主机监控与容器视图、VibeOne 对话轨迹内联审批卡片、实时命令策略演练台（Dry-run）与一键熔断。

## 设计文档目录

| 文档 | 中文版 | English Version |
| --- | --- | --- |
| **PRD、整体方案与五层安全沙箱** | [prd-and-solution.zh-CN.md](./prd-and-solution.zh-CN.md) | [prd-and-solution.en.md](./prd-and-solution.en.md) |
| **技术方案（双仓边界、Rust `russh`、协议/SQLite、ACP MCP 桥接）** | [tech-architecture.zh-CN.md](./tech-architecture.zh-CN.md) | [tech-architecture.en.md](./tech-architecture.en.md) |
| **技术路线（M0–M4）、WBS 任务拆分与测试/红队计划** | [roadmap-and-tests.zh-CN.md](./roadmap-and-tests.zh-CN.md) | [roadmap-and-tests.en.md](./roadmap-and-tests.en.md) |

## 待团队评审确认的关键决策

1. **双仓落位边界**：核心信任根（凭据保险库、`russh` 连接池、策略沙箱、基础 SSH/SFTP、跨端审批与审计）落在 `VibeOne` Rust 内核与桌面骨架；高级运维面板（监控仪表盘、Docker/Systemd 视图、快捷命令、命令广播及未来 K8s/DB 适配器）落在 `VibeOnePlugin`。
2. **ACP 外部 Agent 统一管控**：通过 `vibeone-daemon` 内置 Loopback MCP Bridge，使 Codex / Claude Code 等 ACP Agent 与内置 ReAct 共用同一套策略沙箱、审批门控与审计表，且全程零接触 SSH 密钥。
3. **生产环境（`prod`）硬红线**：即便全局处于 `full_access` 档位，`prod` 级远程主机的写操作与服务变更仍强制人工逐条审批；L3 破坏性/逃逸命令硬熔断且不允许审批绕过。
4. **发布窗口租约（Ops Lease）**：远程主机不提供无限期 `ApproveAlways`，改用带时长、目录、命令集边界且支持一键吊销的临时租约机制，为后续自动化发布做准备。
