# 需求交付工作台的调研依据

调研日期为 2026-12-19。基线为 [VibeOne `2820a8a`](https://github.com/qymlxin/VibeOne/tree/2820a8a)。自述、桌面代码和构建指向不同代际，原有工作区仍会安装 Agent 桥接包。[已有运维设计](https://github.com/qymlxin/VibeOne/tree/docs/remote-ops-design/docs/design/remote-ops) 提出了资源绑定、凭据分离和审计。沿用这些决策、[已确认的四横条标志](../../../assets/brand/README.zh-CN.md)和紧凑双主题体验。

## 开源实现与产品取舍

- [Orca](https://github.com/stablyai/orca) 在 `13b9675` 中把工单队列与工作回报分开。查阅了 GitHub/Linear、协作预览图和[侧栏分区](https://github.com/stablyai/orca/blob/13b9675/src/renderer/src/components/sidebar/SidebarBotsSplit.tsx)。筛选时保持选择和滚动位置稳定，在当前需求里展示进展与下一项决策。舍弃终端与账号接管。

- [Dimo，原 VibeX](https://github.com/DimoADE/Dimo) 区分工作树与变更审阅。旧版 VibeX 视觉规范采用不透明表面并将强调色留给选中状态。每项需求使用一个隔离检出，由不同角色接力，写操作串行。原始消息、方案、任务和发布统一放在详情内，不导入其他 Agent 的会话。

- [Plane Intake](https://docs.plane.so/intake/overview) 将待分拣的消息放在计划外。允许多条消息合并、溯源，由人确认立项。[Symphony 规范](https://github.com/openai/symphony/blob/main/SPEC.md) 区分工单状态和执行尝试。采用受限并发、失败可见、显式重试和人工交接，舍弃其模型传输层。

- [Backstage](https://backstage.io/docs/features/software-catalog/) 给资源关联归属人。[Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/) 单独分析部署结果。资源关联服务、负责人和环境。请求已排队、部署已确认、观察通过是三件事，缺少数据时不能通过健康检查。

## 接口边界

- [Codex SDK](https://developers.openai.com/codex/sdk/) 与 [TypeScript 包](https://github.com/openai/codex/tree/main/sdk/typescript) 公开了线程执行、事件、结构化输出与取消。[Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/overview) 公开了 `query`、[权限控制](https://code.claude.com/docs/en/agent-sdk/permissions)和取消。采用客户自有 API 密钥，参见 [Anthropic 凭据说明](https://code.claude.com/docs/en/legal-and-compliance)与[隔离建议](https://code.claude.com/docs/en/agent-sdk/secure-deployment)。不提供第三方登录、用量转售或账号绝不受限的承诺。

- [飞书事件](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/server-side-sdk/nodejs-sdk/handling-events)和[钉钉 Stream](https://github.com/open-dingtalk/dingtalk-tutorial-nodejs)提供官方长连接，作为收件渠道。按原始字节验证 [GitHub Webhook 签名](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)。草稿机器人可调用[火山方舟](https://docs.volcengine.com/docs/ark/chat-api?lang=zh)或[阿里云百炼](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope)。

- 使用 [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/bindings/http-protocol-binding.md) 交换标准事件。对接 [Kubernetes](https://kubernetes.io/docs/reference/using-api/api-concepts/)、[Prometheus](https://prometheus.io/docs/prometheus/latest/querying/api/)、[Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/)、[Loki](https://grafana.com/docs/loki/latest/reference/loki-http-api/) 和 PostgreSQL 的限定探测或告警。参考 [OWASP 指南](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) 将出站地址限定在运维配置中。
