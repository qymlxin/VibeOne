# 谁能签署与关闭工作

## 独立评审

[GitLab 审批设置](https://docs.gitlab.com/user/project/merge_requests/approvals/settings/)区分提交人与参与修改的人。[GitHub 保护分支](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)支持独立复核最新改动。VibeOne 只能核对平台内的身份，企业需自行配置仓库保护和提交检查。

开启 `separateReviews` 后，方案送审人和本版方案作者不能批准方案。代码评审及测试验收时，送审人和当前任何任务的实际完成人都不能批准。管理员也遵守，参与者仍可退回修改。重开任务会使完成证据失效。在命令事务内检查最新数据。待评审数和队列均在分页前按相同规则筛选。生产发布及回滚仍强制申请人与批准人分离。保留机器身份编号，避免审计记录混淆。

[签署资格](review-availability.zh-CN.md)在送审前后列出人选。`#accountability` 沿用评审对话框。在送审摘要下解释无法通过的具体原因，最多列出三位可审批成员。无人可选时说明如何增配独立评审人。默认选择退回、禁用通过，键盘可直达意见框。长名字可换行。用委托送审、任务完成人、独立评审人和无人可审批四种状态验证双主题及 320 至 1280 像素宽度。

## 事件归属与恢复

[Alertmanager Webhook v4](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)可发送恢复通知。以同一指纹及启动时间匹配恢复。所有仍未恢复的 Alertmanager 事件均需上游确认恢复。认领、探测变绿或手工备注都不能代替恢复。已恢复的事件不会被迟到的重复告警重新打开。记录认领人和时间、解决人和结果，旧记录只展示已知事实。手工事件由运维人员解决，随时可转为跟进收件。

`#recovery` 沿用事件详情。状态和来源后以紧凑列表展示责任人及恢复信息，再展示可用操作。上游活动告警隐藏手工解决，说明原因与 `send_resolved` 设置。验证待处理、已认领、已恢复、手工事件、历史记录、长文案、键盘、窄屏和深色模式。列表保留加载、缺失及重试状态。
