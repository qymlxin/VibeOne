# 独立容器部署中断后的对账与恢复

## 故障与调研

独立 Docker 或 Podman 发布依次创建候选容器、停止原容器、两次改名、启动候选。若在两次改名之间中断，正式服务名会暂时空缺，常规读取找不到容器。[原有恢复流程](runtimes.zh-CN.md) 会避免重试，管理员仍需自行判断各名称对应的容器身份。

按精确名称定位后，只使用 Docker 的 [inspect](https://docs.docker.com/reference/cli/docker/container/inspect/)、[rename](https://docs.docker.com/reference/cli/docker/container/rename/)、[start](https://docs.docker.com/reference/cli/docker/container/start/) 和 Podman 对应的 [inspect](https://docs.podman.io/en/latest/markdown/podman-container-inspect.1.html)、[rename](https://docs.podman.io/en/latest/markdown/podman-rename.1.html)、[start](https://docs.podman.io/en/latest/markdown/podman-start.1.html)。[Kamal](https://github.com/basecamp/kamal-site/blob/main/docs/commands/rollback.md) 同样保留旧容器便于恢复。保留两份容器身份。启动失败后也可能呈现 `created` 状态，因此还须校验持久化的启动前记录和零值启动时间。

## 操作边界与人工复核

创建前将原身份、固定版本摘要和运行配置绑定到签名部署。修改任何已有位置前记下候选身份，下发 `start` 前先持久化启动意图。仅保存身份哈希。确认新版本激活需要候选身份匹配、启动证据及原有就绪检查。旧日志仍可读取，不具备授权恢复所需的记录。

先停接收器、暂停其他写入方并确认引擎没有未完成操作。两条本机命令均需获取接收器独占锁。`reconcile` 只读取当前目标唯一未完成的尝试。核对正式名称、`-vo-previous`、`-vo-next` 所在的精确容器 ID、零挂载、配置标签、固定仓库和状态。仅显示哈希、角色、状态、固定步骤及后续建议，排除密钥、原始 ID、引擎输出与任意命令。网页、代理、插件和常规回执恢复均不能代为操作。

`restore` 要求管理员在主机上明确批准当前计划的摘要。重新核对快照，逐值比对日志，写操作前记录本机 UID、摘要和复核时间。后续计划包含复核序号。证据变化或已使用的批准均会失效。每步执行前重新检查预期状态。遇到不符或执行结果丢失立即停下。二次中断须重新对账和批准。

## 允许的变化

仅在原版先前健康、已知候选从未启动且部署中断时允许写入。候选如已使用正式名，先归还 `-vo-next`。原容器如位于 `-vo-previous`，恢复正式名。仅当原容器已停止才按完整 ID 启动。最后将未激活候选放入 `-vo-previous`。不删除、不创建、不拉取、不停止、不接受任意目标、不换版本、不重放。

回滚中断、已有启动意图、出现未知第三个容器、位置归属错误、状态不明、身份缺失或目的名称被占用时均拒绝程序修复。本机恢复不授予发布权限。单独核对原端口、身份、就绪情况和暂存版本。之后由管理员执行 `recover --verified-unchanged`，通过接收器认证回调记录部署失败。`recover` 也可观察已确认激活的身份或补送已持久化的回执，始终不改托管服务。其余不明情况需升级人工处理。

## 交付页与验证

在等待回执或结果不明的 Docker、Podman 请求下保留现有时间线，增加默认折叠的排障说明。呈现两条可选中的只读命令、校验后的请求 UUID、主机操作角色和人工确认提示。沿用说明块、字号、主题和可见键盘焦点。其他类型、已完成或编号无效时隐藏。静态指引没有远程加载状态。独立原型演练中断后重查与受阻场景，在实现前完成桌面与 320 px 明暗主题、键盘及目检。

覆盖四个改名和停机边界、SQLite 重启恢复、批准失效和重用、陌生容器、启动结果不明、独占锁冲突和认证回执恢复。仅在一次性 Linux Docker 与 Podman 本地资源中复现切换中断和启动响应丢失，不接触客户系统。

## Compose 提交前中断

[Compose up](https://docs.docker.com/reference/cli/docker/compose/up/) 可在版本变化后重建服务。[Compose 的状态协调实现](https://github.com/docker/compose/blob/v2.26.1/pkg/compose/convergence.go)与接收器原子替换覆盖文件是两步。即使还原原字节，文件编号或变更时间也已改变，容器与覆盖文件组合身份无法单独证明原服务是否变动。使用 [Compose 服务列表](https://docs.docker.com/reference/cli/docker/compose/ps/)和 [Docker inspect](https://docs.docker.com/reference/cli/docker/inspect/) 复核同一项目、服务和文件。

新尝试先记录准备阶段，再在替换覆盖文件之前持久化原容器 ID、名称、精确启动时间、项目、服务、镜像摘要和基准文件身份的联合摘要。调用 `up` 前写入提交阶段并绑定新覆盖文件身份。使用完整记录比较并更新。日志写入失败不得执行管理操作。私有主机状态可查看阶段和原摘要，回执不带原始检查数据、路径或标识符。

管理员先停止接收器，独立确认没有待执行操作，恢复精确的旧覆盖文件。仅在明确人工确认、提交前中断、运行身份与原摘要一致、镜像有效、配置吻合且就绪时，允许覆盖文件编号变化并结束本次尝试。结果为失败。候选版本需要提交记录和匹配的覆盖文件才能确认。恢复不写 Docker 或配置。无检查点的旧记录沿用严格规则。验证日志重启、镜像或身份不符、启动时间变化、文件漂移、不健康、提交后不确定、回执重试及隔离的真实 Compose 目标。
