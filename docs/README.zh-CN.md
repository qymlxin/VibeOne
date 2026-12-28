# VibeOne 文档

[English](README.md) · [架构边界](adr/0004-chat-hosts.zh-CN.md) · [原生预览包](guides/chat-build.zh-CN.md)

## 项目会话

- [安装 Mac 个人版](guides/personal-desktop.zh-CN.md) · [本机智能体](design/chat/personal-quickstart.zh-CN.md) · [桌面授权](design/chat/desktop-grants.zh-CN.md)
- [个人 Rust Host](design/chat/local-host.zh-CN.md) · [团队 Go Host](design/chat/server-host.zh-CN.md) · [HTTPS 部署](../deploy/chat/README.zh-CN.md) · [Host v1](design/chat/host-v1.zh-CN.md)
- [React 工作台](design/chat/workbench.zh-CN.md) · [桌面壳](../clients/desktop/README.zh-CN.md) · [成员头像](design/chat/avatar.zh-CN.md) · [官方 SDK 节点](design/chat/execution-node.zh-CN.md)
- [聊天插件](design/chat/apps.zh-CN.md) · [本地文件](design/chat/references.zh-CN.md) · [交接至收件箱](design/chat/intake-bridge.zh-CN.md)
- [旧版备份迁移](design/chat/history-import.zh-CN.md) · [读取延迟](design/chat/load.zh-CN.md)

## 交付平台文档

[English](README.md) · [VibeOne](../README.zh-CN.md) · [术语表](../GLOSSARY.zh-CN.md) · [架构决策](adr/0002-delivery-platform.zh-CN.md)

按使用场景查找操作步骤、设计依据和验证范围。需要对接扩展时，查看[插件 SDK](../packages/plugin-sdk/README.zh-CN.md)。

[研发交接与未完成清单](guides/handoff-0.3.1.zh-CN.md) · [从收件到事件恢复，跟进同一项需求](guides/walkthrough.zh-CN.md)

## 分布式预览版

- [本机体验](guides/cluster-demo.zh-CN.md) · [Compose 与 Kubernetes](guides/cluster-deploy.zh-CN.md) · [压测结果](guides/cluster-capacity.zh-CN.md)
- [架构决策](adr/0003-distributed-delivery.zh-CN.md) · [Rust 与 React](design/delivery/cluster-client.zh-CN.md) · [Go 需求流转与权限](design/delivery/cluster-commands.zh-CN.md)
- [插件生命周期](design/delivery/cluster-plugins.zh-CN.md) · [上架与授权](design/delivery/cluster-catalog.zh-CN.md) · [只读辅助评审](design/delivery/cluster-review-assist.zh-CN.md) · [收件与签名投递](design/delivery/cluster-integrations.zh-CN.md)

以下 0.3.1 文档使用试点服务及其独立存储。

## 接收与安装

- [VibeOne 0.3.1 · 交付范围与未结事项](guides/release-0.3.zh-CN.md)
- [分发前核对组件声明](guides/distribution-review.zh-CN.md)
- [0.3.1 验证记录和制品摘要](guides/release-0.3-verification.zh-CN.md) · [离线核验附件](../deploy/verification/README.zh-CN.md)
- [制作企业私有交付包](guides/pilot.zh-CN.md)
- [核验导入后的服务镜像](guides/image-verification.zh-CN.md)
- [私有部署现场验收](guides/offline-acceptance.zh-CN.md)
- [用 Compose、Helm 或 Linux 服务准备企业部署](guides/installer.zh-CN.md)
- [在 Linux 主机上运行私有工作台](guides/host-install.zh-CN.md)
- [通过 HTTPS 发布 VibeOne 主机](guides/host-proxy.zh-CN.md)
- [安装 VibeOne 工作台](guides/install.zh-CN.md)

**设计与验证**

- [企业私有部署版交付标准](design/delivery/company.zh-CN.md) · [企业发行与离线管理](design/delivery/distribution.zh-CN.md) · [可复核的企业试点交接包](design/delivery/pilot.zh-CN.md)
- [企业私有部署的离线验收](design/delivery/offline-acceptance.zh-CN.md) · [首次登录前准备私有部署文件](design/delivery/installer.zh-CN.md) · [在 Linux 主机上部署 VibeOne 工作台](design/delivery/host-install.zh-CN.md)
- [VibeOne 私有主机的 HTTPS 入口](design/delivery/host-proxy.zh-CN.md) · [可复用的企业试点模板](design/delivery/setup.zh-CN.md) · [项目交付自检与安装证据](design/delivery/readiness.zh-CN.md)
- [工作台加载与升级](design/delivery/loading.zh-CN.md)

## 成员、项目与审计

- [配置项目接入](guides/connections.zh-CN.md)
- [处理个人通知](guides/notifications.zh-CN.md)
- [成员离岗时交接项目工作](guides/ownership-handover.zh-CN.md)
- [留存项目审计事件](guides/audit.zh-CN.md)

**设计与验证**

- [企业登录与身份映射](design/delivery/identity.zh-CN.md) · [企业单点登录交接](design/delivery/identity-setup.zh-CN.md) · [在企业实例增设项目](design/delivery/projects.zh-CN.md)
- [项目成员与邀请](design/delivery/directory.zh-CN.md) · [项目接入方案](design/delivery/connections.zh-CN.md) · [个人通知中心](design/delivery/notifications.zh-CN.md)
- [在公司各项目间查找自己的通知](design/delivery/project-switcher.zh-CN.md) · [个人负责的工作与改派](design/delivery/ownership.zh-CN.md) · [在途工作交接](design/delivery/ownership-handover.zh-CN.md)
- [谁能签署与关闭工作](design/delivery/accountability.zh-CN.md) · [导出项目审计记录](design/delivery/audit-export.zh-CN.md)

## 业务消息与工单

- [对接企业项目](guides/integration.zh-CN.md)
- [将历史工单导入收件箱](guides/ticket-imports.zh-CN.md)
- [从业务消息整理需求草稿](guides/intake-drafts.zh-CN.md)
- [核对业务回复](guides/source-replies.zh-CN.md)
- [用飞书逐题追问并核对业务回复](guides/feishu-questions.zh-CN.md)
- [企业微信只读文本收件](guides/wecom-intake.zh-CN.md)
- [核实 GitLab 评论并交由人工处理](guides/gitlab-replies.zh-CN.md)
- [升级前检查 Jira Cloud 收件](guides/jira-visibility.zh-CN.md)

**设计与验证**

- [离线企业接入演练](design/delivery/integration-lab.zh-CN.md) · [将历史工单导入收件箱](design/delivery/ticket-imports.zh-CN.md) · [从业务消息核对需求草稿](design/delivery/intake-drafts.zh-CN.md)
- [选择整理服务能读到的内容](design/delivery/draft-excerpts.zh-CN.md) · [让澄清记录跟随需求](design/delivery/clarification.zh-CN.md) · [通过已核实来源回告业务方](design/delivery/feedback.zh-CN.md)
- [让业务回复回到需求](design/delivery/source-replies.zh-CN.md) · [从飞书原消息逐题追问](design/delivery/feishu-questions.zh-CN.md) · [企业微信智能机器人长连接收件](design/delivery/wecom-intake.zh-CN.md)
- [GitLab 工单签名收件](design/delivery/gitlab.zh-CN.md) · [在收件前核实 GitLab 工单回复](design/delivery/gitlab-replies.zh-CN.md) · [Jira Cloud 收件与按来源筛选](design/delivery/jira.zh-CN.md)
- [Jira Cloud 可见范围与升级自检](design/delivery/jira-visibility.zh-CN.md)

## 需求与迭代

- [完成一次需求交付](guides/workflow.zh-CN.md)
- [安排迭代与结转未完成需求](guides/iterations.zh-CN.md)
- [在迭代中核对团队分工](guides/iteration-workload.zh-CN.md)
- [协调多条需求的交付顺序](guides/requirement-dependencies.zh-CN.md)
- [撤回需求与恢复推进](guides/requirement-withdrawal.zh-CN.md)
- [项目交付复盘](guides/project-flow.zh-CN.md)

**设计与验证**

- [从业务消息到生产验证](design/delivery/product.zh-CN.md) · [多角色协作与交付证据](design/delivery/collaboration.zh-CN.md) · [跨需求排期与结项](design/delivery/iterations.zh-CN.md)
- [迭代内的团队分工](design/delivery/iteration-workload.zh-CN.md) · [需求间的交付前置](design/delivery/requirement-dependencies.zh-CN.md) · [需求撤回与恢复](design/delivery/requirement-withdrawal.zh-CN.md)
- [项目交付度量](design/delivery/project-flow.zh-CN.md) · [范围变更与事件跟进](design/delivery/follow-up.zh-CN.md)

## 方案、评审与验收

- [关联任务与验收标准](guides/criteria-map.zh-CN.md)
- [对照上次送审核查修订方案](guides/design-comparison.zh-CN.md)
- [查找可签署方案、代码评审或验收的成员](guides/review-availability.zh-CN.md)
- [逐项核对评审问题](guides/review-threads.zh-CN.md)
- [重开任务与核对原证据](guides/task-rework.zh-CN.md)
- [将核对过的改动提交为评审草稿](guides/review.zh-CN.md)

**设计与验证**

- [方案版本中的交互原型](design/delivery/wireframes.zh-CN.md) · [从冻结的验收标准追溯任务](design/delivery/criteria-map.zh-CN.md) · [评审时对比两版方案](design/delivery/design-comparison.zh-CN.md)
- [送审前后查找有资格签署的成员](design/delivery/review-availability.zh-CN.md) · [评审问题逐项核对](design/delivery/review-threads.zh-CN.md) · [说明重开任务的影响](design/delivery/task-rework.zh-CN.md)
- [在客户执行器交接代码](design/delivery/code-review.zh-CN.md) · [将已核对的补丁交给企业代码评审系统](design/delivery/review-drafts.zh-CN.md) · [逐条验收与复测](design/delivery/acceptance.zh-CN.md)
- [交付时冻结的证据档案](design/delivery/evidence.zh-CN.md)

## AI 执行器与构建证据

- [用 systemd 管理独立编码执行器](guides/worker-service.zh-CN.md)
- [在验收主机验证编码引擎](guides/sdk-acceptance.zh-CN.md)

**设计与验证**

- [接入与验收项目执行器](design/delivery/worker-setup.zh-CN.md) · [在隔离 Linux 主机上安装已核对的执行器](design/delivery/worker-service.zh-CN.md) · [编码执行器离线自检](design/delivery/worker-check.zh-CN.md)
- [项目编码执行策略](design/delivery/runner-policy.zh-CN.md) · [在隔离主机验收官方 SDK](design/delivery/sdk-acceptance.zh-CN.md) · [项目 AI 用量与限额](design/delivery/usage.zh-CN.md)
- [从任务到发布的可信构建](design/delivery/builds.zh-CN.md) · [核对 CI 与执行器的源码](design/delivery/build-source.zh-CN.md) · [在代码送审前核对仓库合并记录](design/delivery/merge.zh-CN.md)

## 应用发布与网关

- [发布应用与调整流量](guides/runtimes.zh-CN.md)
- [对账中断的 Docker 或 Podman 部署](guides/container-reconciliation.zh-CN.md)
- [管理多路径网关分流](guides/gateway-routes.zh-CN.md)
- [用公开路径前缀访问上游根目录](guides/gateway-prefix.zh-CN.md)
- [生产交付的业务响应验收](guides/business-checks.zh-CN.md)
- [发布指定版本的 Kubernetes 应用镜像](guides/kubernetes.zh-CN.md)
- [在临时 K3s 上验证 Deployment 发布与回滚](guides/k3s-deployment-lab.zh-CN.md)

**设计与验证**

- [部署接收器向导](design/delivery/receiver.zh-CN.md) · [主机发布与网关流量](design/delivery/runtimes.zh-CN.md) · [更多进程管理器与网关](design/delivery/host-extensions.zh-CN.md)
- [独立容器部署中断后的对账与恢复](design/delivery/container-reconciliation.zh-CN.md) · [多路径网关发布](design/delivery/gateway-routes.zh-CN.md) · [将网关公开前缀转发到上游根路径](design/delivery/gateway-prefix.zh-CN.md)
- [控制多路径网关核验耗时](design/delivery/gateway-probe-budget.zh-CN.md) · [生产发布须有可核实的业务响应](design/delivery/business-checks.zh-CN.md) · [把已批准的镜像发布到指定 Kubernetes 工作负载](design/delivery/kubernetes.zh-CN.md)
- [在临时 K3s 上演练 Deployment 接收器](design/delivery/k3s-deployment-lab.zh-CN.md) · [每个部署目标同时承载一项发布](design/delivery/environments.zh-CN.md) · [同一构建逐环境验证](design/delivery/promotion.zh-CN.md)

## 巡检、处置与恢复

- [部署、观测与恢复 VibeOne](guides/operations.zh-CN.md)
- [工作台首轮访问与 TLS 网关实测](guides/capacity-0.3.zh-CN.md)
- [检查 Linux 内存与可写卷](guides/node-capacity.zh-CN.md)
- [巡检网关证书和 DNS 记录](guides/domain-health.zh-CN.md)
- [巡检指定的 Kubernetes 对象](guides/kubernetes-objects.zh-CN.md)
- [用连续 Prometheus 样本验证发布](guides/prometheus-window.zh-CN.md)
- [处置事件并验证整改](guides/incident-review.zh-CN.md)
- [监控值班处置并避免告警循环](guides/response-metrics.zh-CN.md)
- [备份与恢复 Kubernetes 实例](guides/claim-recovery.zh-CN.md)
- [导出本机支持诊断报告](guides/support.zh-CN.md)

**设计与验证**

- [实例运维与恢复设计](design/delivery/operations.zh-CN.md) · [资源依赖与发布影响](design/delivery/topology.zh-CN.md) · [持续只读巡检](design/delivery/monitor.zh-CN.md)
- [单个 Linux 挂载点的容量检查](design/delivery/node-capacity.zh-CN.md) · [网关发布的证书和 DNS 巡检](design/delivery/domain-health.zh-CN.md) · [Kubernetes 指定对象只读巡检](design/delivery/kubernetes-objects.zh-CN.md)
- [数据服务与链路的只读检查](design/delivery/data-services.zh-CN.md) · [Prometheus 连续验收](design/delivery/prometheus-window.zh-CN.md) · [事件处置、复盘与整改](design/delivery/incident-review.zh-CN.md)
- [事件处置与整改的项目级指标](design/delivery/response-metrics.zh-CN.md) · [运维摘要和平台指标](design/delivery/telemetry.zh-CN.md) · [身份切换、持续服务与隔离检查](design/delivery/continuity.zh-CN.md)
- [备份核对与恢复演练](design/delivery/backup-check.zh-CN.md) · [Kubernetes 实例备份与恢复](design/delivery/claim-recovery.zh-CN.md) · [本机支持诊断](design/delivery/support.zh-CN.md)
- [隔离混合负载验收](design/delivery/load.zh-CN.md)

## 架构与调研

**设计与验证**

- [需求交付工作台的调研依据](design/delivery/research.zh-CN.md) · [界面设计 · 需求工作台](design/delivery/interface.zh-CN.md) · [服务契约与恢复设计](design/delivery/service.zh-CN.md)
- [原型进入实现的检查结果 · 通过](design/delivery/validation.zh-CN.md)
