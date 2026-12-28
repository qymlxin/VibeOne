# 用团队预设创建群聊

[English](teams.md) · [Host v1](host-v1.zh-CN.md) · [终端](portable-cli.zh-CN.md) · [原版实现](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L1157-L1223)

团队预设包含一组按顺序新建的项目角色和一个空会话的标题。每位角色使用固定引擎，第一位是默认接收者。新角色和会话遵循项目现有访问权限。创建团队不会发送消息、生成任务、迁移 SDK 身份、供应商配置、历史或隐藏上下文，也不会改变项目用户和人员权限。

## 来源和客户端行为

旧版[首次引导](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/onboarding/OnboardingModal.tsx#L320-L325)及[项目操作](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/spaces/SpaceOverview.tsx#L1005-L1023)使用 `fullstack-squad`。旧内核把所有未知编号都当作第二种预设。现在将它明确命名为 `dev-test`，拒绝未知编号。[客户端共用的静态数据](../../../packages/chat-presets/teams.json)按 `{id,title,members:[{name,role}]}` 数组保存原版中文名称和职责。Host 不加载模板，其他客户端可自行提供不同的角色组合。

| 预设和标题 | 成员顺序和职责 |
| --- | --- |
| `fullstack-squad` · 全栈协同研发群 | 架构师负责技术方案拆解、接口设计与风险评估。全栈开发负责前后端功能编码与测试验证。代码审查负责代码质量审查、安全检查与性能建议。 |
| `dev-test` · 研发测试协同群 | 研发助手负责代码分析、实现与问题排查。测试验证负责编写并执行自动化回归测试。 |

提交前展示项目、标题、姓名、职责、引擎和默认接收者，说明所有角色都会在本项目中新建。已有同名角色时提示冲突，允许操作者核对现有成员并另行创建会话。禁止按名称自动绑定已有角色、增加权限、创建隐藏单聊或发送起始指令。已注册角色的引擎可能暂时离线。

## Host 原子命令

由主用户通过 `POST /v1/projects/{project}/commands` 提交 JSON，使用匹配的 Origin 及新的 `Idempotency-Key` UUID。只有本项目管理员可以提交或重放。拒绝观察者、普通成员、已配对设备、App 及执行节点。协议不传预设编号。

```json
{
  "type": "team.create",
  "title": "研发测试协同群",
  "members": [
    {"name":"研发助手","role":"代码分析、实现与问题排查","engine":"codex"},
    {"name":"测试验证","role":"编写并执行自动化回归测试","engine":"claude"}
  ]
}
```

必须按顺序提供 2 至 8 位成员，字段与上例完全一致。沿用标题、姓名和职责的长度上限，在去掉首尾空白前分别最多 240、64 和 2,048 个 UTF-8 字节。空值、未知字段、重复 JSON 键、空字符、非法列表或 `codex` 和 `claude` 以外的引擎返回 400。[SQLite](../../../crates/local-host/src/schema.sql) 和 [PostgreSQL](../../../services/chat/internal/host/schema.sql) 均有 `UNIQUE(project,name)` 约束。姓名去掉首尾空白后与本项目已有角色重名，或在本次提交内重复，均返回 409。标题可重复。

取得现有项目锁，复查权限和本用户请求回执，再尝试插入。在同一个 [SQLite 事务](https://www.sqlite.org/lang_transaction.html)或 [PostgreSQL 事务](https://www.postgresql.org/docs/current/tutorial-transactions.html)内按顺序新建所有角色、群聊、有序成员和回执，返回 `{"id":"SESSION_UUID"}`。任何失败都整体回滚。相同请求键和相同字节返回原有结果，同键不同正文触发冲突。禁止降级为多次独立请求。

## 终端预览

```sh
vibeone-chat team list
vibeone-chat team VO dev-test codex,claude
vibeone-chat team VO dev-test codex,claude --apply --confirm "$DIGEST"
vibeone-chat --retry "$REQUEST" team VO dev-test codex,claude --apply --confirm "$DIGEST"
```

离线列出模板。可以为所有成员指定一个引擎，也可以按预设顺序为每位成员分别指定。预览和提交要求管理员权限。预览不会写入，显示 Origin、用户、项目、精确成员列表和 SHA-256 确认摘要。摘要绑定 Origin、用户、项目、预设和精确命令。核对后再确认。同名冲突由 Host 最终判定。投递结果不明时，使用原请求 UUID 和相同的已确认命令手动重试。旧版 Host 可能拒绝该操作，升级后再使用。

## 验证

在现有表结构的独立 SQLite 原型中，让最后一位成员重名，确认没有残留新成员、会话、回执或轮次。随后提交有效请求，重放返回相同编号，成员顺序正确，轮次数为零，修改正文和权限降级均被拒绝。两种 Host 都要测试回滚、多副本并发、重名、过期确认、未知预设、混合引擎、错误字段数量、权限、旧版 Host 和终端完整预览及提交流程。页面布局和键盘验证归入工作台设计。
