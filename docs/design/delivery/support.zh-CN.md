# 本机支持诊断

服务启动失败、执行积压、可能需要迁移或恢复后项目仍暂停时，实例运维人员需要一份小型报告。涉及项目权限或私有证据的排查继续使用[项目自检](readiness.zh-CN.md)、[审计导出](audit-export.zh-CN.md)和[备份核验](backup-check.zh-CN.md)。本机命令仅覆盖一个公司实例，不提供安全认证，不探测在线端点，不授予权限，也不授权重试。

## 调研与边界

[Troubleshoot 采集器](https://troubleshoot.sh/docs/support-bundle/collecting/)及其[开源规范](https://github.com/replicatedhq/troubleshoot-specs)把证据选取与后续分析分开。[sos report](https://github.com/sosreport/sos/blob/main/sos/report/__init__.py) 展示了广泛收集主机信息时需要脱敏的原因。这里从固定计数、版本号和枚举的白名单开始，不打包文件或命令、日志、配置、环境变量、标识、路径、个人信息、消息、源码、提示词、备注、端点、凭据及快照。日期仅保留采集的 UTC 时刻。报告与安装规模仍属内部信息。

1. 记录采集程序的软件包、Node、SQLite 版本，平台与架构类别，权限分组和实例数据卷的剩余空间区间。不推测正在运行的服务版本、可用内存或供应商就绪状态。区分缺失、不可访问及不安全链接文件，拒绝链接形式的实例根目录。

2. 用现有契约在本地解析最多 8 MiB 的项目配置。每个凭据引用用不同的本地占位值复核结构关系，不打开任何凭据文件。仅检查最多 4,096 个不同引用的文件元数据，分类统计缺失、不安全和访问范围过宽的条目。汇总各类选配接入的项目覆盖量、无部署目标的项目及生产缺项，包括缺少构建门禁、签名回执和健康检查引用不匹配。未启用选配能力本身不记作故障。引用清单不完整时跳过统计。

3. 仅在支持的库版本上使用单个只读事务统计排队执行、等待至少 15 分钟的执行、没有有效租约的在途执行、待整理收件、未解决事件、插件投递失败、需核对的回复及待回执或结果不明的部署尝试。按审计序号获取最后一条事件的粗略时间区间。单列恢复标记、恢复中断的执行、暂停监控和暂扣投递。各计数可能重叠，不能把所有回执缺失或回复不明归因于恢复。

## 采集保护

仅使用可信且受运维人员控制的本地路径。配置和数据库分开在[受限 Node 子进程](https://nodejs.org/download/release/v22.16.0/docs/api/child_process.html)中读取，不继承环境变量，不调用 shell，每部分最多 8 秒、32 KiB 输出。失败时保留具体的不可用状态，不填零、不输出底层错误。单项失败保留其他证据。容器内只读挂载实例并断网。命令不启动服务、不获取服务租约、不迁移、不备份数据库，也不启用 SDK。

使用 [Node SQLite 读取接口](https://nodejs.org/download/release/v22.21.0/docs/api/sqlite.html)、[不信任库内模式](https://www.sqlite.org/security.html)和只读查询模式。在线[预写日志](https://sqlite.org/wal.html#read_only_databases)要求已有普通 WAL 和共享内存文件。按 SQLite 的 [Unix](https://raw.githubusercontent.com/sqlite/sqlite/master/src/os_unix.c) 与 [Windows](https://raw.githubusercontent.com/sqlite/sqlite/master/src/os_win.c) 文件系统实现请求只读共享内存。确认无辅助文件后才对静止的单文件使用 [immutable URI 模式](https://www.sqlite.org/uri.html)。采集后复核文件身份和静止状态。遇辅助文件不全、回滚日志或状态切换时跳过。运维人员应避开并发启停、文件替换与升级。

## 命令与核验

```sh
npm run --silent support:collect -- --dir /company --to /transfer/support.json
npm run --silent support:verify -- --from /transfer/support.json --sha256 "$EXPECTED_SHA256"
```

在实例外新建一个 0600 文件。拒绝链接、覆盖、无效或重复参数以及超过 32 KiB 的文件。使用规范化的 UTF-8 JSON 信封，对严格校验后的报告计算内置 SHA-256 校验值。标准输出返回整文件 SHA-256 和状态摘要。核验无需实例、配置或网络。可选的独立摘要用于固定文件字节。自带校验值仅用于发现损坏，无法证明来源。任何另行授权的传递前均由运维人员复核报告。

使用全新、运行中及已停机的测试实例覆盖版本不兼容、存储缺失或损坏、WAL 不完整、权限及链接异常、实际恢复暂停、敏感字段哨兵和报告篡改。核对在线未检查点写入是否可见，逐字节比较数据库及辅助文件并核对文件清单。不改网页界面。

## 容器交付

无 Node 的主机也能使用已核验的服务镜像执行相同命令。采用 Docker [只读绑定挂载](https://docs.docker.com/engine/storage/bind-mounts/#use-a-read-only-bind-mount)与固定子命令。采集允许实例根目录下配置不全，实例目录只读，另设可写传递目录，目标为 `/transfer` 下的新文件。核验只挂只读传递目录。两者均禁止联网和拉取，不挂载 Docker 套接字。本功能沿用系统主机管理流程，不增加项目页面。覆盖运行、停机、残缺实例、重复写入、改目录、联网、摘要不符及原始目录权限。

`coverage.chat` 按项目统计已配置飞书、钉钉或[企业微信](wecom-intake.zh-CN.md)的项目数，同一项目只计一次。离线配置检查仅汇报数量，不判断连接存活。验证单独使用企业微信的项目不会泄露帐号标识或凭据名。
