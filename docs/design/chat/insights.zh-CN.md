# 项目用量与诊断

[English](insights.md) · [交互原型](insights.html) · [可选客户端应用](continuity.zh-CN.md) · [旧版轮次摘要](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/components/trajectory/TurnSummaryBar.tsx)

## 产品边界

旧桌面端在每轮对话内显示 Token 用量，保留这项能力。新增可独立停用的客户端应用 **用量与诊断**。用户通过 **查看项目用量** 主动打开。仅通过 App SDK 的专用只读服务申请当前项目的汇总数据。应用不接触凭证和 SQL，不订阅事件、不后台轮询、不外传监控数据、不接账单或调用模型。停用后移除入口与临时数据，聊天、检索、派发和审批仍可使用。桌面端和网页端共用同一视图，无需设置。

沿用现有弹层、项目配色与键盘焦点。顶部选择含今天在内的最近 7 或 30 个 UTC 自然日，显示输入与输出 Token 及实际有用量报告的轮数。显示相应天数的每日轮次趋势，并提供无障碍表格或可读日期标注。全历史 SDK 合计、当前状态和脱敏 Host 诊断独立展示。支持手动刷新、切换项目丢弃迟到结果、加载中、无历史、无用量、离线和失败重试状态。验证 320 像素宽度不横向溢出，检查深浅主题、键盘操作和超大整数换行。

## 部署

把[独立应用目录](../../../examples/chat-plugins/insights/)与本次部署选择的其他应用一起加入[审核后的目录](apps.zh-CN.md)。应用只声明 `insights.read`。打开 **项目插件**，选择 **信任并启用 用量与诊断**，再点击 **查看项目用量**。仅此时才允许调用 `insights.current`。切换周期或展开每日明细都复用当前快照。刷新时选择 **返回项目插件** 并再次执行命令。关闭对话框会取消请求。请求失败时留在应用列表，提示重试。选择 **停用 用量与诊断** 移除入口。

## Host 数据范围

`GET /v1/projects/{project}/resources/insights/current` 只接受当前项目成员的主 Bearer 身份，含只读成员。拒绝其他项目、配对设备、节点凭证、其他资源标识和参数。每次请求返回同一只读快照。禁止返回单轮消息、提问、回答、步骤、命令、错误原文、文件名、标题、各类标识、模型上下文句柄、配置、价格和具体时间点。仅显示 UTC 自然日，不按用户或会话细分。输入与输出分列参考 [OpenTelemetry 的 Token 指标](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/README.md)，无需发送任何遥测数据。

| 字段                   | 含义                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`        | Host 数据库结构版本，当前为 1                                                                                                                               |
| `members`、`agents`    | 当前策略中的真实成员数与项目内配置的 Agent 数                                                                                                               |
| `sessions`、`archived` | 本项目全部会话数与其中归档的会话数                                                                                                                          |
| `node`                 | `{online,engines}`。与 space 使用相同的执行节点配置判定和 45 秒时限，仅允许 `codex` 与 `claude`，离线返回空列表。轮询时提供的输入类型未持久化，不自行推测。 |
| `total`                | 全部保留轮次，含已归档会话和清空队列产生的取消记录                                                                                                          |
| `last7`、`last30`      | 按 UTC 时间段内创建的轮次统计当前状态和已上报用量                                                                                                           |
| `days`                 | 固定 30 条，从早到晚排列，每条包括 YYYY-MM-DD 格式的 `date` 和相同指标                                                                                      |
| `engines`              | 固定 `codex`、`claude` 两项，按分配的 SDK 汇总全历史，含未执行的工作                                                                                        |

每组指标包含数值字段 `turns`、`queued`、`running`、`cancelling`、`cancelled`、`failed`、`interrupted`、`succeeded`、`contextErrors`、`reported`。七种状态之和等于 `turns`。只有存储的 `context_error` 计入 `contextErrors`。每轮只统计一次，多 Agent 派发按每位参与者生成的独立轮次计算。不含私人资料库、插件数据和项目外的任务。

`input` 与 `output` 使用非负十进制字符串，精确保留超出 [JSON 可互操作整数范围](https://www.rfc-editor.org/rfc/rfc8259#section-6) 的 Token 合计。只有含完整 SDK 输入和输出用量的完成报告才增加 `reported`。当 `reported` 为零时，虽然两个累加器的字符串都是 `"0"`，界面仍应显示未上报。已上报的零是实际值。不推算缺失的用量、成本、模型身份和限制。

## 实现与验证

保持统计独立于常规 space 请求和写锁。个人 Host 复用经核验的只读 WAL 连接，在快照中复核动态项目所有权，四秒超时，逐行检查是否取消。用 128 位整数累加以避免 [SQLite 整数溢出](https://www.sqlite.org/lang_aggfunc.html)。Go 复用搜索并发上限，使用四秒超时、PostgreSQL 只读快照和[精确的聚合结果](https://www.postgresql.org/docs/current/functions-aggregate.html)，最多生成 62 组 SDK 与日期组合。不额外维护统计表，不增加日常写入工作。

用合成数据验证项目与凭证隔离、未上报与零的区别、状态合计、超大用量精度、UTC 日期边界、归档与取消、节点心跳、响应体大小和读 2.5 万轮期间的独立写入。除用户主动刷新和重试外，只有打开应用才发起请求。

复测 Go 路径时，将 `CHAT_TEST_DATABASE_URL` 指向一次性 PostgreSQL 数据库。在 `services/chat` 目录执行以下命令。按需执行的测试使用 2.5 万轮合成报告，48 个进程内 HTTP 并发请求，分别经过一或两个 Host 实例，期间另发 10 次 space 请求，不含外部网络与网关耗时。

```sh
CHAT_TEST_HISTORY_LOAD=1 go test -count=1 -run '^TestInsightsLoad$' -v ./internal/host
```

个人 Host 在 `crates/local-host` 下执行以下命令。测试创建临时 SQLite 库，生成 2.5 万轮消息，分别以 1、8 和 24 个并发请求读取汇总或历史窗口，期间穿插 10 次常规 space 请求。个人 Host 最多接受 32 个进行中的请求，测试为正常工作区操作保留余量。耗时包括进程内 HTTP 处理与 JSON 编解码，不涉及网关、外部客户端或模型。

```sh
cargo test --release --locked measure_local_history_reads -- --ignored --nocapture
```
