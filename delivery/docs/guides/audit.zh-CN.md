# 留存项目审计事件

管理员可在「审计日志 → 导出记录」选择最近 500 条，或从上次项目序号之后开始，核对范围并下载本批。填 0 从第一条开始。导出独立于列表搜索，请在换批前确认文件保存成功。普通成员保留原时间线权限。导出省略备注与显示名。项目、操作人和对象编号仍可能是敏感信息。

通过[接入配置](connections.zh-CN.md)启用「审计采集」。只将主机为该项目生成的 `auditKey` 以仅属主可访问的文件（0600）交给采集工具。与个人、订阅、指标凭据分开。指定无路径、无末尾斜杠的可信 HTTPS 源，每段使用独立新目录。仅限隔离测试时可使用数字回环地址的 HTTP。

```sh
npm run -s audit -- collect --origin https://work.example --project SHOP --key-file /private/AUDIT_KEY --to /vault/001
npm run -s audit -- verify --from /vault/001 --checkpoint-sha256 SAVED_DIGEST
npm run -s audit -- collect --origin https://work.example --project SHOP --key-file /private/AUDIT_KEY --resume /vault/001 --checkpoint-sha256 SAVED_DIGEST --to /vault/002
```

每段把返回的 `checkpoint` 独立保存，将 `SAVED_DIGEST` 替换为对应的值。每段最多读取 20 批（`--batches` 可选 1 到 20），包含每行一条记录的私有 `events.jsonl`，最后写入 `checkpoint.json`，记录文件摘要与上段位置引用。仅接收已完成校验的段。`more` 为真时基于末段续读，保持固定终点。否则下一次开始新区间。段可以为空。不要编辑位置或覆盖失败的段。从最近的已验证位置重试到新目录。明确单一采集负责人，另行保存独立备份。

每行是 [CloudEvents 1.0](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) JSON 事件，与插件载荷的结构一致，不附带推送签名。集中日志系统按结构化 JSON 读取并加上实例标识，使用实例、`source` 和 `id` 联合去重。通过受保护的访问日志记录读取活动。恢复或特权变更后，务必对照独立留存日志进行核对。未经独立保管的摘要只能检测损坏。此文件不能代替签名账本和数据库备份。

自建采集器使用 `GET /api/audit/SHOP`，携带 `Authorization: Bearer …`。首次指定 `after=0` 和 `limit=500`。完成持久化再保存 `cursor`，用于下次的 `after`。保持 `through` 直到 `more=false`，之后省略 `through`。项目内序号可以不连续。HTTP 409 时不要猜测位置，应核实来源实例、快照时间与历史记录。HTTP 429 时降低频率并遵循 `Retry-After`，机器端点每分钟最多 90 次请求。管理员用自己的身份读取 `/api/projects/SHOP/audit-export`。详见[设计](../design/delivery/audit-export.zh-CN.md)。
