# 导出本机支持诊断报告

[English](support.md) · [安装](install.zh-CN.md) · [运维和恢复](operations.zh-CN.md) · [证据设计](../design/delivery/support.zh-CN.md)

服务启动失败、工作积压或恢复后仍暂停时，可在主机执行此命令。一份报告覆盖**一个公司实例的全部项目**，仅由获授权的实例运维人员采集。命令无需服务登录和网络连接，不上传、不启动执行器、不改配置、不备份、不迁移，也不重试部署。

## 采集与核验

在可信发行包根目录使用已安装的依赖和 Node 22.18 或更高版本执行。指定包含 `project.json`、`secrets/` 和 `data/` 的公司实例目录。写入服务应正常运行或完全停机，避开启停、升级、密钥轮换、恢复及文件替换过程。使用支持 SQLite 锁的本地存储。容器中优先采用只读实例挂载、独立可写的传递目录和断网环境。

```sh
umask 077
TRANSFER="$(mktemp -d)"
npm run --silent support:collect -- --dir .vibeone/company --to "$TRANSFER/support.json"
npm run --silent support:verify -- --from "$TRANSFER/support.json"
```

采集命令仅在实例外**新建** UTF-8 JSON 文件，最大 32 KiB，权限为 `0600`。重复运行请换新文件名。将原始采集成功时返回的 `sha256` 值独立保存在可信记录中。命令输出单个 JSON 对象，包含 `format`、`bytes`、`sha256`、`configuration`、`database`。退出码 0 表示导出或核验成功，两部分仍可能报告异常。失败时检查参数、权限、文件类型和可用空间。错误输出会省略输入内容和本地路径。

接收人只需相同发行包和报告。将 `TRANSFER` 设为接收目录，`EXPECTED_SHA256` 设为独立留存的 64 位小写十六进制摘要。保留文件原有字节，包括末尾换行。核验拒绝链接文件，以及在 POSIX 上授予组或其他人任何权限的文件。平台访问控制列表需另行核对。

```sh
npm run --silent support:verify -- --from "$TRANSFER/support.json" --sha256 "$EXPECTED_SHA256"
```

核验检查固定格式 `io.vibeone.support.v1`、规范编码、允许字段、计数关系和内置的 `contentSha256`。可选的独立摘要用于核对整个文件。内置校验值用于发现损坏，能替换文件的人也能重新计算它。仅凭核验无法证明作者、时效、实例数据完整性或安全合规。

## 判断证据

在本地打开已核验的 JSON。`report.capturedAt` 是采集开始时的 UTC 时间。配置和数据库读取进程各有八秒超时，两部分观察时点不同。无法读取的部分会省略计数，应按未知处理。`ready` 表示该部分可检查，不代表健康认证。

| 部分 | 排查方式 |
| --- | --- |
| `runtime` | 软件包、Node、SQLite 版本及平台和架构均属于采集程序。请另行对照已部署的服务版本。 |
| `storage` | 复核权限较宽的 `shared`、链接或类型异常的 `unsafe`。`private` 仅表示未设置 POSIX 组和其他人权限位。`unchecked` 表示需另行检查权限。`available` 按 256 MiB、1 GiB、10 GiB 划分数据卷剩余空间，升级前仍需检查实际容量。 |
| `configuration.coverage` | 每个字段按已配置该能力的项目数统计。与 `projects` 对照，检查收件 API、聊天、工单、草稿机器人、执行器、构建、部署、生产、监控、告警、订阅、指标及审计接入。选配项可有意关闭。实际活动请查[项目自检](install.zh-CN.md)。 |
| `configuration.targets` | 按环境统计，检查缺少构建门禁的生产目标、缺少流水线签名回执的生产目标以及引用缺失或跨环境健康检查的目标。变更前复核[接入配置](connections.zh-CN.md)。 |
| `configuration.references` | 只检查最多 4,096 个不同凭据引用的文件元数据，复核缺失、无法检查、权限较宽和不安全的条目。链接、空文件和超过 32 KiB 的文件视为不安全。采集不打开凭据文件。需要校验实际值时，另行在私有环境执行 `instance:check`。 |
| `database.mode` | `wal` 读取含预写日志的已提交工作，`standalone` 读取静止单文件。两者均无法证明服务进程是否运行。 |
| `database.audit` | `events` 是已存事件数。`latest` 按序号取最后一条，区分无事件、一天内、七天内、更早、时间无效和领先采集时刻超过五分钟。判断时效前先核对时钟同步。 |

### 积压与恢复

- `database.work` 汇总全库当前记录。关注待整理收件、按最后更新时间计算排队至少 15 分钟的执行，以及缺少有效租约的在途执行。复核执行器在线情况、队列和中断或失败历史。后续尝试成功后，原来的失败记录仍可能保留。

- 复核未解决和已确认的事件，尤其是其中的严重事件。重试前先在获授权的上游系统核对待投递或失败的插件消息、结果未知的回复和待确认的部署。处于发布或观察阶段的需求只计算最后一次发布的最后一次尝试。`uncertainDeployments` 已包含在 `unsettledDeployments` 中。

- `database.recovery.markers` 按项目恢复事件计数，一次恢复可能产生多个标记。参照[恢复流程](operations.zh-CN.md)，复核带恢复标记的中断执行、暂停的监控和暂扣的订阅投递。部分计数重叠，发布或回复结果不明也可能另有原因。采集不会自动恢复任何操作。

### 某部分不可用时

- 新数据库出现 `missing` 或 `empty` 可能正常。已有部署应先核对实例根目录和挂载卷，再启动服务。`unsafe` 和 `unreadable` 需要检查本地文件类型、访问权限及存储。

- 配置为 `invalid` 表示 JSON 或字段校验失败。`inconsistent` 表示使用本地凭据占位值时静态关系校验未通过。`references.state` 为 `incomplete` 时不展示不完整的凭据清单。`limited` 表示达到限制，例如 8 MiB 配置大小、引用数量、内存或时间上限。

- 数据库为 `busy`、`changed` 或 `incomplete` 时，在状态稳定后重新采集。完整保留数据库、WAL、共享内存及回滚日志，切勿为强行采集而删除文件。遇到 `unsupported`，应对照可信发行包复核 `schema`，按已验证的升级或恢复流程处理。

## 安全试用

使用全新的临时目录和模拟名称。首次启动服务前，预期 `configuration` 为 `ready`，`database` 为 `missing`。按组织清理流程处置临时试用目录及其生成的凭据。

```sh
umask 077
TRIAL="$(mktemp -d)"
npm run --silent instance:init -- --dir "$TRIAL/company" --project TRIAL --name Trial --owner Operator --runner >/dev/null
npm run --silent support:collect -- --dir "$TRIAL/company" --to "$TRIAL/support.json"
npm run --silent support:verify -- --from "$TRIAL/support.json"
```

任何另行批准的传递前均应复核文件。报告省略凭据、路径、姓名、标识、业务正文、配置、日志和备份文件。版本号、采集时间和活动统计仍可能敏感，应使用私密渠道并缩短保留时间。原实例、私有配置、日志、凭据目录和备份应留在获授权的主机上。
