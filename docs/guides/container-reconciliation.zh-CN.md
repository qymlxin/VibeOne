# 对账中断的 Docker 或 Podman 部署

[English](container-reconciliation.md) · [主机接入](runtimes.zh-CN.md) · [设计与调研](../design/delivery/container-reconciliation.zh-CN.md)

本流程适用于独立 Linux 接收器上的**单个无状态容器**。仅当部署在接收器发出候选启动请求前中断时，才能恢复此前健康的原容器。不会更改发布计划，也不会代为批准回滚。Compose、Swarm、Kubernetes、进程管理器和网关按各自手册处理。

## 确定本次请求

在交付时间线中，展开等待回执或结果不明的签名请求下的 **Docker 主机对账指引** 或 **Podman 主机对账指引**。用 Tab 可选中完整的核对命令。页面不会调用主机。使用专用接收器管理员账号登录可信主机，保持本地引擎、配置、私有文件和原始日志不变。从已安装的项目目录操作，将 `R` 设置为对应接收器目录，`ATTEMPT` 设置为该请求完整的 UUID。

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
```

202 表示接收成功，结果仍待确认。先等待正常发布窗口结束。若仍需处理，通过服务管理器停止接收器，暂停其他自动化，核对引擎没有在途操作。对 SQLite 日志及预写日志 WAL 做一致性保护备份。本机命令持有接收器独占锁，无法阻止其他账号或服务直接写入同一引擎。

- `settled` 已确认结果。`receipt` 只待补送已有回执。`accepted` 表示日志能证明尚未提交变更。后两者用既有的 `recover` 命令处理。

- `applying` 或 `uncertain` 须先核对精确绑定。尝试缺失或目标不同需调查。禁止通过删除日志、编辑尝试或重发请求解锁。

```sh
npm run -s runtime -- reconcile "$R" "$ATTEMPT"
```

## 核对三个固定名称

核对项目、环境、发布、需求、操作和运行配置。`official` 为正式服务名，`standby` 追加 `-vo-previous`，`stage` 追加 `-vo-next`。`null` 表示空位。`unverified` 表示读取、身份、标签、挂载或状态校验失败。对照变更记录核查原版和候选的角色、身份哈希、版本摘要和启动时间。报告需保密，已省去原始容器 ID、凭据和引擎输出。

| `decision.action` | 管理员操作 |
| --- | --- |
| `manual-review` | 先停下。命令退出码为 1。保留证据并调查归属、回滚中断、激活不明或状态变化。 |
| `observe` | 引擎已收到启动请求且预期候选确实启动。用 `recover` 观察，若就绪失败则按独立审批流程申请回滚。 |
| `check-original` | 原容器已运行，候选已停放。单独复核就绪情况并确认本次部署失败。 |
| `restore` | 本机写入前审阅每个预定步骤和精确的批准摘要。 |

引擎尝试启动失败后仍可能显示 `created` 且启动时间为零。即使如此，已记录 `starting` 时仍禁止恢复。候选无法追踪、第三个名称已占用、状态不明、归属缺失或回滚中断也不能执行恢复。按事件流程核对引擎审计记录。若激活结果仍无法判断，保持尝试未结。独立确认实际状态后再恢复常规处置。

## 仅批准启动前修复

`restore` 要求已有持久化候选身份、`staged` 检查点和已批准的原版。根据中断位置，计划会显示下列有序步骤中尚需执行的部分。

1. `return-candidate-to-stage` 将未激活的候选放回 `stage`，释放正式名称。
2. `return-original-name` 将已停止的原容器从 `standby` 改回 `official`。
3. `start-original` 仅按精确 ID 启动已停止的原容器。
4. `park-candidate` 将从未启动的候选从 `stage` 移到空闲的 `standby`。

取得组织内所需授权，将复核证据记录在事件工单。手动把 `APPROVAL` 设置成包含 `sha256:` 的完整 `approval` 值。摘要将审阅的计划绑定至当前日志和核查结果。执行授权来自本机账号。禁止用管道传递批准值、自动批准或重复执行。

```sh
npm run -s runtime -- restore "$R" "$ATTEMPT" --approve="$APPROVAL"
```

任何写入前，日志先记录批准摘要、有效用户 ID 和 UTC 时间。每步重新核对余下步骤对应的名称分布。不会删除、拉取、重建或停止任何容器。若状态变化或响应丢失，立即停下，重新检查在途操作并获取新的 `reconcile` 报告。即使第一步失败，已用摘要仍会失效。命令成功返回 `check-original`，尝试继续保持未结。

## 确认实际结果

对于 `check-original`，核对原容器身份、制品摘要、回环端口、服务就绪、业务响应、停放候选及无在途操作。执行 `inspect` 并与已批准的原版比较。

```sh
npm run -s runtime -- inspect "$R"
```

仅在人工确认后，将本次部署记录为**失败**。接收器复查原容器、本地镜像和停放候选身份。服务恢复后，本次发布仍然失败。

```sh
npm run -s runtime -- recover "$R" "$ATTEMPT" --verified-unchanged
```

对于 `observe`、`accepted` 或待送 `receipt`，使用以下常规命令。它可观察激活结果、记录变更前失败或补送已保存的认证回执。不会写入容器。回调丢失后可按同一尝试补送。非零退出或 `uncertain` 需继续核查。

```sh
npm run -s runtime -- recover "$R" "$ATTEMPT"
npm run -s runtime -- status "$R" "$ATTEMPT"
```

确认 `settled` 后，在工作台核对相同请求的回执。通过原服务管理器恢复接收器，重新执行独立[业务验收](business-checks.zh-CN.md)。若候选从未提供服务，重新申请发布并走审批。若已激活的候选失败，在原绑定上申请回滚。

## 升级与复验

保留已有配置和 SQLite 数据库。读取旧日志时不会补造身份。`reconcile` 将缺少检查点的尝试标记为 `legacy`，不给恢复批准。按既有 `recover` 流程操作前，核对引擎历史和精确身份。旧尝试缺少固定候选 ID，已激活结果依赖原有的版本核对、身份已变化、启动证据和就绪检查。原版仍在服务且无暂存冲突与在途操作时，沿用人工确认流程。仅凭名称或版本摘要不能推断修复安全。

在一次性 Linux 主机上，按照[回环镜像仓库演练](runtimes.zh-CN.md#复现-linux-验收)在 Docker 和无特权 Podman 中准备 `old`、`new` 两份 BusyBox HTTP 镜像。使用本地套接字，禁用远程引擎覆盖。将 `OLD`、`NEW` 设置为固定摘要。[隔离脚本](../../scripts/container-recovery-lab.ts) 为每种场景创建唯一标签容器和本机回调，模拟中断后清理相应实验资源。

```sh
node --experimental-strip-types scripts/container-recovery-lab.ts --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" docker podman
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" docker podman
```

两种引擎都应通过 `missing-name`、`start-uncertain` 和 `activated`。分别核查批准恢复后真实旧版 HTTP 响应、激活状态不明时零回执、启动响应丢失后仅一份成功回执。第二条命令验证正常发布与回滚。

在独立 Debian 13 ARM64 主机使用 Docker 26.1.5 和无特权 Podman 5.4.2 复验 `f1d9d32`。六组中断场景及两组正常发布、重复抑制和回滚全部通过。演练使用受控本地镜像并注入响应丢失，未模拟磁盘损坏、多主机故障转移和客户业务负载。
