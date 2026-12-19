# VibeOne 0.3.1 · 交付范围与未结事项

[English](release-0.3.md) · [实测记录和制品摘要](release-0.3-verification.zh-CN.md) · [组件声明核对](distribution-review.zh-CN.md) · [核验交付包](pilot.zh-CN.md) · [安装](install.zh-CN.md) · [现场验收](offline-acceptance.zh-CN.md) · [支持诊断](support.zh-CN.md)

本版本面向企业独立私有部署。每家公司单独配置服务、数据库、凭据与存储，成员可在获授权的项目之间切换。每个实例有一个进程向本机 SQLite 数据库写入。工作台使用简体中文。离线安装向导、交互原型和需要身份认证的正式应用分别使用。

## 0.3.1 修订内容

新试点选用 0.3.1。暂停使用 0.3.0 镜像进行生产分发，其中全局 npm 的部分依赖命中了公开安全公告。应用依赖和最终镜像内容均需检查，见[运行环境调整](../design/delivery/distribution.zh-CN.md)。新服务阶段只复制官方 Node 可执行文件和入口，不携带 npm、npx、Corepack 或 Yarn。依赖安装在构建端完成。独立编码执行器继续使用获批的 SDK 软件包。

数据库结构仍为 6。升级前须使用已核验的备份和获批的新镜像演练替换，只保留一个写入进程。已安装 0.3.0 的实例也要演练。分架构核对提交号、压缩包与校验清单的摘要，以及[导入后的镜像](image-verification.zh-CN.md)。和客户重新确认验收证据。新版工具支持核验[准确记录原文及约定排除项](offline-acceptance.zh-CN.md)，还可独立核验授权验收人的签名。禁止复用旧版指纹或将旧版批准视为本版已签收。

## 走通一条代表性需求

1. 在[收件箱](http://127.0.0.1:4317/#/VO/inbox)合并业务消息和工单，检查去重、来源权限和脱敏。可选[方舟、百炼或企业 HTTPS 接口](intake-drafts.zh-CN.md)整理可编辑草稿，由人确认发送内容和建单内容。

2. 明确负责人和验收标准，[安排迭代](iterations.zh-CN.md)，拆解依赖并核实标准覆盖。打开 [VO-127](http://127.0.0.1:4317/#/VO/work/VO-127/design) 对比退回的方案与重提版。批准前检查[评审问题](review-threads.zh-CN.md)、可签署人员及原型验证。

3. 用[独立执行器](worker-service.zh-CN.md)运行选定的角色协作流程，审阅建议，核对补丁再生成[代码评审草稿](review.zh-CN.md)。十类 AI 角色共用两种官方编码接入，即 `@openai/codex-sdk` 与 Claude Code 使用的 `@anthropic-ai/claude-agent-sdk`。任一步失败即停，不使用 ACP、替代传输或自动切换厂商。人员评审及发布审批仍需完成。

4. 核对逐项验收、构建证据、获批的不可变版本与回滚目标。独立流水线或接收端执行签名请求，核对回执和[业务检查](business-checks.zh-CN.md)后再结项。发生事件时，通过 [VO-128](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) 核对认领、交接、恢复和[复盘整改](incident-review.zh-CN.md)。

## 隔离演练已经覆盖的范围

| 领域 | 证据与范围 |
| --- | --- |
| 业务收件 | 使用签名样例与本机服务验证[渠道接入](integration.zh-CN.md)、[企业微信](wecom-intake.zh-CN.md)、工单导入、重放、人工审阅、授权和[回复处理](source-replies.zh-CN.md)。Jira、飞书、GitHub、GitLab 各有独立可见范围。 |
| 需求交付 | 从澄清到结项共九个阶段，以合成数据验证官方 SDK 加载、请求边界、取消、角色交接和独立 Git 工作区。[计费 SDK 验收](sdk-acceptance.zh-CN.md)另行执行。 |
| 客户应用发布 | 隔离环境运行真实的 [Kubernetes Deployment](k3s-deployment-lab.zh-CN.md)、[Docker、Compose、Podman、Swarm、PM2、systemd 和 Supervisor](runtimes.zh-CN.md)。NGINX、Traefik、Caddy、HAProxy 均验证加权流量、多路径、前缀处理与回滚。 |
| 运维 | [十四类资源](operations.zh-CN.md)覆盖 HTTP、DNS、TLS、Kubernetes 工作负载与对象、受管运行环境、搜索、Tempo、Prometheus、Loki、PostgreSQL、MySQL、Redis、Node Exporter。使用预先配置的检查和[事件指标](response-metrics.zh-CN.md)。搜索支持 Elasticsearch 与 OpenSearch。 |
| 平台部署 | Linux [systemd、PM2](host-install.zh-CN.md) 搭配 [NGINX、Traefik](host-proxy.zh-CN.md)，以及 Compose、Kubernetes、Helm。K3s 隔离环境验证了持久化、TLS 入口与[卷恢复](claim-recovery.zh-CN.md)。使用单节点实验环境及本地卷。 |
| 身份与支持 | 本地邀请、项目权限、私有测试身份服务的 OIDC、[审计导出](audit.zh-CN.md)、支持报告和恢复演练。用 0.2.0 原始源码验证数据库结构从 4 升至 6。 |

## 切换流量前的升级检查

- 停止写入，保留配置、凭据、审计位置和已核验备份。在独立副本上完成[升级与回退](operations.zh-CN.md)。回退使用升级前的数据并核对后续写入，旧程序不得打开已迁移的线上库。

- 逐路核验 [Jira Cloud 收件](jira-visibility.zh-CN.md)。匹配的建单事件须显式携带值为 JSON null 的 `issue.fields.security`。缺字段返回 `422 jira_security_missing`。无法核实可见范围时，只可另行批准并导入允许公开的字段，不得自行补造权限。

- 若客户端显式携带 `:443`，重新生成 NGINX 站点并复核错误主机和来源拦截。Linux 主机修改或回退配置后复查服务权限。新的 Compose 日志支持[确认提交前恢复](runtimes.zh-CN.md)，缺少证据的中断继续排查。

- 检查在途需求中只含不可见字符的旧凭据，必要时复测或退回。新请求拒绝无效实测文本，历史审批结论保持原样。

## 正式交付前尚未完成的工作

按具体客户、环境及确切版本，用[十六项现场验收](offline-acceptance.zh-CN.md)逐项记录启用范围。客户证据与未结事项保存在已核验的交付包以外。通用演练或缺少原始证据的验收表均不能作为生产批准。

| 时间点 | 负责方 | 还要取得的证据 |
| --- | --- | --- |
| 对外分发前 | 发行方与安全负责人 | 核对源码和依赖分发权、镜像及主机漏洞审查、事件支持、留存与服务承诺。批准发行提交、签发人和独立信任渠道。授权发行方签发前交付包未签名。 |
| 启用收件前 | 客户集成负责人 | 在选定的飞书、钉钉、企业微信、GitHub、GitLab 或 Jira 沙箱核对可见范围、签名收件、去重、撤回策略以及该来源实际支持的回复方式。与所选草稿服务核验脱敏、留存和费用上限。 |
| 启用编码前 | 客户研发负责人 | 取得专用授权凭据并限定费用，为每个选定的官方 SDK 各完成一次真实调用。复核取消、仓库边界、产物、补丁及实际评审路径。禁止使用个人会话凭据和替代传输。 |
| 开放生产访问前 | 客户运维与身份负责人 | 验证实际 DNS、TLS、离职撤权、最小权限、审计导出、接近生产的容量及存储单写隔离。在批准的隔离目标演练应用预发布、告警、失败、回滚和备份恢复。约定停机与数据损失上限并比对实测结果。 |
| 最终签收前 | 业务与交付负责人 | 使用批准的测试数据，由真实评审人员完整处理一项代表性需求。未结项注明负责人和截止日，明确约定排除项，核对证据索引后再关单。 |

## 报价和方案中需要说明的产品边界

本版本不提供共享多租户 SaaS 管理平台、多写数据库、自动跨地域故障切换、商业授权服务器、订阅计费及多语言运行界面。若客户要求这些能力，需要另行建设或对接。当前独立私有部署不依赖它们。新增运行环境适配器需单独设计契约和联调。

插件 SDK 使用签名事件。旧桌面可执行插件、桌面数据自动迁移、从浏览器任意远程执行命令和未批准的自动发布均不在本版本范围内。交付包须单独核验后安装，包内不含客户凭据或云端授权。
