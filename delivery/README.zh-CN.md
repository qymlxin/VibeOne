# VibeOne · 需求、交付与运维

[English](README.md) · [文档导航](docs/README.zh-CN.md) · [术语](GLOSSARY.zh-CN.md) · [安装与存储](docs/guides/install.zh-CN.md)

这是 VibeOne 的可选工具。桌面端和网页会话可独立运行。在源码仓库中先执行 `cd delivery`。在解压后的交付源码包中直接进入 `VibeOne/`。以下命令和相对路径均以该目录为准。

本目录的两个 npm 锁文件、Helm Chart 与历史校验记录沿用 `0.3.1` 交付格式。这一编号用于兼容已有部署，与桌面应用版本独立。请分别备份本地 Host、交付 SQLite 和交付 PostgreSQL 数据。它们不会自动同步。只导入经过核对的收件内容，保留独立的凭据和人工审批。

## 从业务消息到上线

[试点交付范围](docs/guides/release-0.3.zh-CN.md) · [验证记录](docs/guides/release-0.3-verification.zh-CN.md) · [交付设计](docs/design/delivery/product.zh-CN.md)

将聊天消息与工单整理为共同维护的需求，评审设计、拆解开发、验证发布，再把生产事件关联回原始业务问题。企业独立部署，使用自有凭据。编码执行仅通过官方 Codex SDK 与 Claude Agent SDK。

![需求详情、验收标准、任务、来源和交付阶段](docs/images/workspace.png)

## Go 与 PostgreSQL 并发服务

[本机体验](docs/guides/cluster-demo.zh-CN.md) · [部署双副本](docs/guides/cluster-deploy.zh-CN.md) · [插件生命周期](docs/design/delivery/cluster-plugins.zh-CN.md) · [压测结果](docs/guides/cluster-capacity.zh-CN.md)

React 网页通过单线程 Rust WebAssembly 内核检查任务依赖和插件代次。Go API 副本通过 PostgreSQL 共享会话、事务和审计，独立 Go 工作进程投递签名事件。每家企业独立部署。[三个可选插件](examples/cluster-plugins/)分别提供交付核对、任务依赖分析和只读辅助评审。API 和投递进程无需 Node.js。前端构建和可选的独立官方 SDK 执行器使用 Node.js。

Go 服务支持手工录入、CloudEvents 或 GitHub 收件，以及任务拆解、独立评审、验收证据和一个手工验证环境。下文的 SQLite 服务保留更完整的聊天渠道和运维接入。两套数据库独立，暂未提供生产 SQLite 历史迁移。

[查看插件中心](docs/images/cluster-plugins.png) · [查看辅助评审面板](docs/images/cluster-review.png)

## SQLite 本地演示

[用 17 个步骤体验周报交付](docs/guides/walkthrough.zh-CN.md) · [对比 NGINX 与 Traefik 首轮及后续访问](docs/guides/capacity-0.3.zh-CN.md)

使用 Node.js 22.18 或以上版本及 npm 10。在交付目录运行以下命令。

```sh
npm ci --ignore-scripts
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

## 配置私有部署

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

## 验证交付工具

```sh
npm run check
npm run verify:integrations
npx playwright install chromium
VIBEONE_BROWSER=chromium npm run test:ui
```

接入演练使用本机临时端点与模拟流水线。Kubernetes 离线检查以及真实 Prometheus、Alertmanager、PostgreSQL、MySQL、Redis、Elasticsearch、OpenSearch、Tempo、node_exporter、Loki 演练见[运维手册](docs/guides/operations.zh-CN.md)。另见[全部设计](docs/README.zh-CN.md)和[开源调研](docs/design/delivery/research.zh-CN.md)。
