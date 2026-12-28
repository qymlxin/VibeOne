# 0003 · 轻客户端内核与分布式交付

[English](0003-distributed-delivery.md) · [旧版决策](0002-delivery-platform.zh-CN.md)

## 决策与范围

每家企业独立部署。新模式替换 0002 中的单写者、进程内会话和 Node HTTP 服务，保留项目隔离、人工审批和 SDK 约束。之前本地草案考虑用 Rust 提供 HTTP，按本次要求改由 Go 承担并发，Rust 负责客户端单线程计算。旧试点使用自己的数据库继续运行。只给旧服务加一层代理，仍然无法并发写入，切换实例也会丢失登录态。

| 组件 | 职责 | 故障边界 |
| --- | --- | --- |
| React 网页与编译为 WebAssembly 的 Rust 内核 | 展示工作台，本地计算任务依赖与就绪状态 | 内核不持有密钥、系统命令、服务端权限或后台线程。所有变更由服务端重新验证。 |
| 负载均衡与 Go API 副本 | 同源网页和接口、权限、请求限额、会话轮换、查询、收件与流转事务 | 下个请求可以落到任一健康副本，不依赖会话粘滞。 |
| 每企业独立 PostgreSQL | 成员会话、版本、项目索引、去重、证据、审计与出站队列 | 单主或托管高可用入口，不共享 SQLite 卷。数据库不可用时拒绝操作。 |
| 独立 Go 工作进程 | 并发投递、租约、有限重试、接收方验签 | 慢订阅者不占用数据库事务、不阻塞网页响应。至少一次投递。 |
| 隔离编码执行器 | 仅沿用官方 Codex 和 Claude Agent SDK 策略 | 禁止 ACP、命令桥、模拟协议及自动批准。未接通的能力不展示为可用。 |

## 一致性和限制

副本采用一致的项目策略和密钥。浏览器会话绑定会话修订号与凭据指纹。查询幂等记录前先确认成员及项目权限。一次事务中预留请求键，锁定需求，检查版本与角色，更新业务记录并写审计和已配置的出站事件。同键不同内容拒绝，重试返回原结果。不同需求可以由不同副本并发写入。每家企业独立存储，数据键含项目。公共入口终结 TLS 并限制整体速率，分别限制各服务请求并发和连接池上限。

旧试点和新数据库分离，无隐藏回退或跨库双写。在隔离库演练。客户需要的命令、身份、自动化和历史数据未核对前不切换存量客户。评估期可以撤下新入口、恢复原试点入口。生产回退前需先导出并核对新写入。

## 验收

两个独立 API 实例共用数据库，交替验证登录与注销、并发重复和冲突写入、过期版本、项目隔离、工作进程竞争及故障恢复。验证 React 用户流程和 Rust 计算。使用 2.5 万条需求、48 客户端，分别记录首轮、持续访问、各类操作、环境及错误。历史耗时包含连接排队，不能直接解释成语言差距。

## 调研

[Orca](https://github.com/stablyai/orca) 将客户端与远程执行分离。参考 [Rust 目标支持](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html) 划分纯计算边界。[pgxpool](https://pkg.go.dev/github.com/jackc/pgx/v5/pgxpool) 提供有界并发连接。[River](https://github.com/riverqueue/river) 展示了事务内入队。仅在队列领取使用 PostgreSQL [SKIP LOCKED](https://www.postgresql.org/docs/16/sql-select.html#SQL-FOR-UPDATE-SHARE)。会话 Cookie 参考 [OWASP 会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)。
