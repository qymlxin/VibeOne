# VibeOne · 项目会话

[English](README.md) · [架构决策](docs/adr/0004-chat-hosts.zh-CN.md) · [迁移核对表](docs/guides/main-parity.zh-CN.md) · [构建预览包](docs/guides/chat-build.zh-CN.md) · [项目记忆](MEMORY.zh-CN.md)

和项目管家梳理计划，请研发角色提出改动，选一段内容交给评审。Host 保存队列和历史，可以从网页、桌面或终端接着处理。不同 Agent 各自保留上下文。切换到另一台 Host 不会搬运数据。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-workbench-dark.png">
  <img src="docs/images/chat-workbench.png" alt="用合成数据演示灰度发布评审、对话页签、路由差异以及写给另一位成员的草稿">
</picture>

| 组件 | 运行方式 |
| --- | --- |
| 个人 Host | [Rust 与 SQLite](docs/design/chat/local-host.zh-CN.md) 绑定回环地址。原生进程可直接提供界面，无需另装数据库服务、Node.js 或模型。 |
| 团队 Host | [Go 副本与 PostgreSQL](docs/design/chat/server-host.zh-CN.md) 共用项目回执、历史和执行租约。参见 [NGINX 与 TLS 部署示例](deploy/chat/README.zh-CN.md)。 |
| 接入端 | [React 网页](docs/design/chat/continuity.zh-CN.md)、[Electron 桌面](clients/desktop/README.zh-CN.md)、[Rust 命令行](docs/design/chat/cli.zh-CN.md)和[短期只读设备配对](docs/design/chat/devices.zh-CN.md)，使用同一套 [Host 接口](docs/design/chat/host-v1.zh-CN.md)。 |
| 执行 | 独立的 [TypeScript 节点](deploy/chat/node-kit/README.zh-CN.md)只使用官方 Codex SDK 和 Claude Agent SDK。禁用 ACP，不提取登录态、不混用账号、不提供替代模型传输。手动版和服务端支持离线排队，个人应用需先启用本机执行。 |
| 扩展 | [八个可选聊天插件](docs/design/chat/apps.zh-CN.md)和 [12 个本机桌面工具](clients/desktop/README.zh-CN.md)。启用前逐一审查代码与权限。业务服务独立运行。 |

## Apple Silicon Mac 个人版

在 [0.4.0 发布页](https://github.com/qymlxin/VibeOne/releases/tag/v0.4.0)下载 **VibeOne-personal-mac.zip**，[校验后双击 VibeOne.app](docs/guides/personal-desktop.zh-CN.md)。应用自动启动 Rust Host 并检测本机两个工具。确认项目后由 Codex 官方运行时使用默认本机认证。Claude Code 需要安装可选 SDK，并在本次启用时填写本人的开发者 API Key。无需输入 VibeOne 密钥、安装 Node.js 或部署服务器。

预览包采用临时签名，未经 Apple 公证，设备策略可能阻止打开。发送前请核对本机配置、工具和工作目录。使用智能体可能产生费用。

## 从源码体验聊天

准备 Node.js 22.18 以上、npm 10、C 工具链和 rustup 管理的 Rust。在仓库根目录启动临时项目。

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run demo:chat
```

打开终端输出的回环地址，使用提示的临时文件里的访问密钥。演示不会启动执行节点。按 Ctrl+C 退出，演示数据随之删除。体验服务端需额外安装 Go 1.26 和 PostgreSQL 16 工具，必要时将 `PG_BIN` 指向其 bin 目录，再执行 `npm run demo:chat:server`。

1. 创建会话或[团队](docs/design/chat/team-editor.zh-CN.md)。用 @ 选择一人，或核对顺序后指派给多人。每位成员独立占用一个轮次。只有一位 Agent 的对话也对授权项目成员可见。
2. 启动[执行节点](docs/design/chat/node-setup.zh-CN.md)前先检查队列。待执行的任务可能产生费用。每项目同时只有一份执行租约。[Claude 提问与文件确认](docs/design/chat/decisions.zh-CN.md)需要运维明确开启。
3. 使用[页签和对照阅读](docs/design/chat/parallel.zh-CN.md)、[检索](docs/design/chat/lookup.zh-CN.md)与[核对摘录](docs/design/chat/excerpts.zh-CN.md)比较方案。需要交给独立系统时，可选用[本机收件文件](docs/design/chat/intake-bridge.zh-CN.md)。

## 桌面与迁移

如需浏览器或自管执行节点，可选 [macOS 手动包](docs/design/chat/personal-launch.zh-CN.md)或初始化 [Host 私有目录](docs/design/chat/local-host.zh-CN.md)。在工具版桌面按 ⌘/Ctrl J，选择本机项目目录，按需启用文件、Git、终端、预览或评审工具。节点[执行目录](docs/design/chat/session-roots.zh-CN.md)单独绑定。仅在私人 Mac 上使用[可选本机保留模式](docs/design/chat/personal-retain.zh-CN.md)。

单独保留旧数据备份。导入前先[核对功能差异](docs/guides/main-parity.zh-CN.md)。参见[验证结果与发布边界](docs/guides/chat-status.zh-CN.md)和 [48 路读取实测](docs/design/chat/load.zh-CN.md)。

## 独立交付项目

[试点交付范围](docs/guides/release-0.3.zh-CN.md) · [验证记录](docs/guides/release-0.3-verification.zh-CN.md) · [交付设计](docs/design/delivery/product.zh-CN.md)

将聊天消息与工单整理为共同维护的需求，评审设计、拆解开发、验证发布，再把生产事件关联回原始业务问题。企业独立部署，使用自有凭据。编码执行仅通过官方 Codex SDK 与 Claude Agent SDK。

![需求详情、验收标准、任务、来源和交付阶段](docs/images/workspace.png)

## 分布式预览版

[本机体验](docs/guides/cluster-demo.zh-CN.md) · [部署双副本](docs/guides/cluster-deploy.zh-CN.md) · [插件生命周期](docs/design/delivery/cluster-plugins.zh-CN.md) · [压测结果](docs/guides/cluster-capacity.zh-CN.md)

React 网页通过单线程 Rust WebAssembly 内核检查任务依赖和插件代次。Go API 副本通过 PostgreSQL 共享会话、事务和审计，独立 Go 工作进程投递签名事件。每家企业独立部署。[三个可选插件](examples/cluster-plugins/)分别提供交付核对、任务依赖分析和只读辅助评审。API 和投递进程无需 Node.js。前端构建和可选的独立官方 SDK 执行器使用 Node.js。

这个版本支持手工录入、CloudEvents 或 GitHub 收件，以及任务拆解、独立评审、验收证据和一个手工验证环境。下文的 0.3.1 试点仍保留更完整的聊天渠道和运维接入。两套数据库独立，暂未提供生产 SQLite 历史迁移。

[查看插件中心](docs/images/cluster-plugins.png) · [查看辅助评审面板](docs/images/cluster-review.png)

## 0.3.1 交付试点演示

[用 17 个步骤体验周报交付](docs/guides/walkthrough.zh-CN.md) · [对比 NGINX 与 Traefik 首轮及后续访问](docs/guides/capacity-0.3.zh-CN.md)

使用 Node.js 22.18 或以上版本及 npm 10。在项目根目录运行以下命令。

```sh
npm ci
npm run demo
```

打开[工作台](http://127.0.0.1:4317/)。演示仅监听本机，自动登录，无需外部账号。项目均为样例，请勿录入敏感信息。

- 在[收件箱](http://127.0.0.1:4317/#/VO/inbox)将客户消息与支持工单整理为同一需求，也可以[试用 CSV 工单样例](docs/guides/ticket-imports.zh-CN.md)。
- 到 [VO-123](http://127.0.0.1:4317/#/VO/work/VO-123/overview)处理同价商品的排序规则，核对澄清历史。
- 打开 [VO-125](http://127.0.0.1:4317/#/VO/work/VO-125/design)，验证两页补货提醒原型。
- 打开 [VO-127](http://127.0.0.1:4317/#/VO/work/VO-127/design)，展开「对比方案」核对退回意见与重提版本，再到 [VO-126](http://127.0.0.1:4317/#/VO/work/VO-126/design) 查看代码评审。
- 进入 [VO-124](http://127.0.0.1:4317/#/VO/work/VO-124/overview)逐项验收，在 [VO-120](http://127.0.0.1:4317/#/VO/work/VO-120/delivery)查看交付档案并核对下载文件。
- 打开 [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/tasks)查看任务依赖和分工，再到 [VO-121](http://127.0.0.1:4317/#/VO/work/VO-121/delivery)检查上线观察条件。
- 在 [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) 跟进导出变慢的生产事件，核对[我的通知](http://127.0.0.1:4317/#/VO/notifications)，也可在[安装向导](http://127.0.0.1:4317/#/VO/install)预览私有部署。

## 0.3.1 企业试点

在[集成与插件](http://127.0.0.1:4317/#/VO/integrations)打开「新实例向导」，为新公司配置角色、评审策略和可选服务。下载的模板不含凭据，交给部署人员先预演。也可以直接使用[六人团队示例](deploy/examples/company.setup.json)。

| 指南 | 涵盖内容 |
| --- | --- |
| [试点交接包](docs/guides/pilot.zh-CN.md) | 源码、离线交互原型、接口、依赖清单与可选 Docker 服务镜像。 |
| [安装与登录](docs/guides/install.zh-CN.md) | 独立企业实例、项目权限、六类人员角色、OIDC 与个人密钥。 |
| [部署到 Linux 主机](docs/guides/host-install.zh-CN.md) | 工作台使用 systemd 或 PM2，维护服务账号权限，配置 [NGINX 或 Traefik HTTPS 入口](docs/guides/host-proxy.zh-CN.md)。 |
| [交付一项需求](docs/guides/workflow.zh-CN.md) | 九个阶段、十类 AI 角色、版本化原型、任务证据、评审与隔离编码执行器。 |
| [核对方案变化](docs/guides/design-comparison.zh-CN.md) | [评审问题](docs/guides/review-threads.zh-CN.md)、[验收标准覆盖](docs/guides/criteria-map.zh-CN.md)、[迭代负荷](docs/guides/iteration-workload.zh-CN.md)与[人员交接](docs/guides/ownership-handover.zh-CN.md)。 |
| [创建评审草稿](docs/guides/review.zh-CN.md) | 补丁重放核验，以及在独立评审机创建 GitHub 或 GitLab 草稿。 |
| [配置项目接入](docs/guides/connections.zh-CN.md) | 私有接入方案、凭据交接、启用历史与回退。 |
| [对接企业系统](docs/guides/integration.zh-CN.md) | 飞书、钉钉、[企业微信](docs/guides/wecom-intake.zh-CN.md)、GitHub、GitLab 工单、[Jira Cloud 可见范围核验](docs/guides/jira-visibility.zh-CN.md)、CloudEvents、CDEvents 构建与签名回执。 |
| [整理业务草稿](docs/guides/intake-drafts.zh-CN.md) | 可选方舟、百炼或企业 HTTPS 接口。采纳或发送前先核对[来源回复](docs/guides/source-replies.zh-CN.md)和[飞书追问](docs/guides/feishu-questions.zh-CN.md)。 |
| [Kubernetes 应用发布](docs/guides/kubernetes.zh-CN.md) | 可选独立接收端、批准的镜像摘要、线上版本核对和单独审批回滚。 |
| [主机与网关发布](docs/guides/runtimes.zh-CN.md) | Docker、Podman、Compose、Swarm、PM2、systemd、Supervisor，以及 NGINX、Traefik、Caddy 和 HAProxy 加权分流。 |
| [部署与运维](docs/guides/operations.zh-CN.md) | Compose 和 Kubernetes、十四类运维资源、定时巡检、Prometheus、事件、恢复与回滚。 |
| [事件处置与复盘](docs/guides/incident-review.zh-CN.md) | 认领、交接、恢复、复盘、整改和[值班指标](docs/guides/response-metrics.zh-CN.md)。 |
| [现场验收](docs/guides/offline-acceptance.zh-CN.md) | 16 项本地检查、证据索引、未结清单、[SDK 验收](docs/guides/sdk-acceptance.zh-CN.md)与[数据卷恢复](docs/guides/claim-recovery.zh-CN.md)。 |
| [扩展 SDK](packages/plugin-sdk/README.zh-CN.md) | 签名事件接收、工单封装、构建与部署辅助函数。 |

每家公司单独部署实例，使用单个 SQLite 写入进程。执行器、供应商凭据、生产部署权限彼此隔离。由企业流水线或单独授权的接收端执行获批变更。关键节点由人确认，运维根据已核实的结果和最新健康证据完成交付。当前界面使用简体中文。

## 验证交付试点

```sh
npm run check
npm run verify:integrations
npx playwright install chromium
VIBEONE_BROWSER=chromium npm run test:ui
```

接入演练使用本机临时端点与模拟流水线。Kubernetes 离线检查以及真实 Prometheus、Alertmanager、PostgreSQL、MySQL、Redis、Elasticsearch、OpenSearch、Tempo、node_exporter、Loki 演练见[运维手册](docs/guides/operations.zh-CN.md)。另见[全部设计](docs/README.zh-CN.md)和[开源调研](docs/design/delivery/research.zh-CN.md)。

## 旧版桌面历史

保留 [2820a8a 原始源码](https://github.com/qymlxin/VibeOne/tree/2820a8a)，在备份副本上运行[桌面 v2](docs/design/chat/history-v2.zh-CN.md) 或[索引版](docs/design/chat/history-import.zh-CN.md)导入器。符合条件的独立会话以暂停归档方式保留。[个人资料库](docs/design/chat/portable-library.zh-CN.md)可保存支持的群聊和个人会话只读副本。不迁移供应商会话或登录态。旧版可执行插件需经审查后适配 App SDK。
