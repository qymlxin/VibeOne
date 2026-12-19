# 导出项目审计记录

企业交接和增量采集需要固定项目事件范围。参考 [GitLab 审计事件](https://docs.gitlab.com/user/compliance/audit_events/)、[GitHub 组织审计](https://docs.github.com/en/organizations/keeping-your-organization-secure/managing-security-settings-for-your-organization/reviewing-the-audit-log-for-your-organization)、[CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) 和 [NDJSON](https://github.com/ndjson/ndjson-spec)。复用插件的项目相对来源、事件编号、类型、对象、UTC 时间、操作人编号、可选需求和序号。禁止输出姓名、备注、客户原文、凭据、URL 和 SDK 结果。身份和对象编号仍属敏感信息。

管理员在审计日志标题区展开独立面板。明确范围与关键词搜索互不影响，可选最近 500 条或从指定项目序号之后开始。先核对范围、固定终点、数量、起止时间、少量示例和隐私说明，再下载本批 JSONL。手动切换后续批次。编辑、项目变化、权限失效、失败与刷新时清除旧数据。覆盖失效游标、断线、过期响应、防重复、加载、空态、窄屏、键盘与深色状态。提供专用只读采集接入项。先验证独立页面原型再接入产品。

管理员和可选的项目级机器端点分离。采集凭据无权列项目或登录工作台，通过接入配置轮换或移除。按序号正序单批最多 500 条。起点数字必须是本项目的实际序号或零，起点本身不包含在内。返回由序号与公开事件 SHA-256 组成的位置标记。下一次请求固定下界与含末项的上界。位置不存在、不属于项目、对应内容变化或范围倒置均拒绝，序号允许间断。读取不会再生成审计事件，在代理处保护访问日志。位置只核对对应事件的连续性，特权篡改、恢复回退及历史删除仍需独立备份与留存。

测试跨项目穿插、并发新增、模拟恢复、非管理员、密钥分离、命令行翻批、独立摘要检查与小屏。下游按部署实例、来源及事件编号共同去重。从旧库恢复后需重新核对采集位置。
