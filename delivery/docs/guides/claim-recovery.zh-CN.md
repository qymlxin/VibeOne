# 备份与恢复 Kubernetes 实例

[English](claim-recovery.md) · [安装向导](installer.zh-CN.md) · [主机快照](operations.zh-CN.md) · [设计](../design/delivery/claim-recovery.zh-CN.md)

保留原卷直到运维验证恢复副本。使用已验交付包源码内的[维护 Chart](../../deploy/helm/vibeone-recovery)和同包镜像。本流程只处理 VibeOne 数据库。配置、用户凭据、仓库、执行器检出与密钥应分开保管。记录最后允许写入的时间、可接受的数据丢失量和停机时长。

## 准备独立存储和凭据

示例安装名和命名空间都为 `shop`，已有持久卷声明（PVC）为 `vibeone-data`。先确认集群、底层卷、权限、空间和服务镜像摘要。仅授权运维可以创建能挂载这些卷或密钥的 Pod 和 Job。使用加密存储，隔离其他写入者，禁止无关网络访问。限制任务日志的可见范围。

- 准备独立于原数据的 `shop-archive` 加密归档卷。恢复时另备 `shop-new` 空卷，存储须支持 POSIX 文件锁、同步和硬链接。兼容的 CSI 驱动优先用 [ReadWriteOncePod](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)。名称不同仍需确认底层存储独立。UID/GID 1000 应可按需访问。目标卷与临时磁盘需容纳完整数据库，并为迁移、日志和增长留空间。每次备份会在归档卷另存一份全量副本。

- 通过企业密钥管理流程准备专用 Ed25519 签名密钥。备份时提供 Secret `shop-sign`，仅含 `private.pem`（PKCS#8）。读取时提供独立的 `shop-verify`，仅含受信任的 `public.pem`（SPKI）。参数和日志不得含密钥内容。任务只读挂载指定 PEM，文件上限为 4096 字节。轮换后按恢复点选择匹配密钥，重新创建任务。[Secret subPath](https://kubernetes.io/docs/concepts/configuration/secret/) 不会实时更新挂载文件。

- 离线打开已核验的 `install.html`，或由管理员进入 **集成与插件 → 安装 VibeOne → Kubernetes / Helm → 备份与恢复**。填写命名空间、不可变服务镜像、可选的拉取 Secret、快照编号 `week-01` 和对应卷及密钥名称。输入只留在浏览器。核对预览、勾选确认再下载。编辑会清除确认，返回安装方案会丢弃维护表单。

## 1. 停写与备份

在 **备份** 中选择原卷、归档卷与签名 Secret。每次操作使用新编号。在已验源码根目录本地渲染，审阅唯一的固定命令 Job，核对命名空间及原卷只读挂载。不会安装 Helm 钩子或自动备份计划。

```sh
umask 077
kubectl config current-context
kubectl -n shop get deployment/vo-shop pvc/vibeone-data pvc/shop-archive
CHART=./deploy/helm/vibeone-recovery
helm template backup-week-01 "$CHART" -n shop -f week-01.backup.values.json > backup.yaml
kubectl -n shop create --dry-run=server -f backup.yaml
```

在已批准的维护窗口暂停流量、回调、执行器以及可能拉起服务的自动调谐，协调在途发布。正常停止唯一写入进程，等其所有 Pod 退出，确认原卷不再有其他使用者。下面的选择器针对上述 Helm 安装。自定义 Deployment 须使用实际名称、选择器和卷。

```sh
kubectl -n shop scale deployment/vo-shop --replicas=0
kubectl -n shop wait --for=delete pod -l app.kubernetes.io/instance=shop --timeout=3m
kubectl -n shop get pods,pvc
```

确认干净停机后，提交已核对的任务，查看条件及日志。须同时取得 `Complete` 与已签名结果。独立留存数据库 `sha256`、时间、`schema`、`lastEvent`、公钥标识、镜像摘要及实例标识。将整个 `snapshot-week-01` 目录复制到集群外受保护的存储，保留数据库、清单与签名。备份任务释放挂载后方可重启原服务。若计划切换，继续暂停写入。

```sh
kubectl -n shop create -f backup.yaml
kubectl -n shop get job/vo-dr-backup-week-01
kubectl -n shop wait --for=condition=complete job/vo-dr-backup-week-01 --timeout=61m
kubectl -n shop logs job/vo-dr-backup-week-01
```

常规备份后若继续使用原卷，恢复单副本，确认就绪与读权限后再开放流量。

```sh
kubectl -n shop scale deployment/vo-shop --replicas=1
kubectl -n shop rollout status deployment/vo-shop --timeout=8m
```

## 2. 校验和演练

依次选择 **校验** 与 **演练**，输入相同快照编号、归档卷、验签公钥 Secret 和独立保存的 64 位数据库摘要。两者均只读归档卷。演练另在临时存储中恢复、执行迁移、核对暂停项并清理副本。按生成的命令渲染两个文件。逐个审阅、运行，等待完成、核对日志并确认释放挂载后再执行下一项。

```sh
helm template verify-week-01 "$CHART" -n shop -f week-01.verify.values.json > verify.yaml
helm template drill-week-01 "$CHART" -n shop -f week-01.drill.values.json > drill.yaml
```

每个已审清单按以下方法执行。演练时将 `verify` 换为 `drill`，下节单独获准恢复时换为 `restore`。任务失败时可直接查看。超时只代表已达到等待上限，不能据此判断完成。

```sh
ACTION=verify
kubectl -n shop create --dry-run=server -f "$ACTION.yaml"
kubectl -n shop create -f "$ACTION.yaml"
kubectl -n shop wait --for=condition=complete "job/vo-dr-$ACTION-week-01" --timeout=61m
kubectl -n shop logs "job/vo-dr-$ACTION-week-01"
```

确认 `signed`、`pinned` 均为真。对照原备份核对 `schema`、`lastEvent` 与 `sha256`。保存演练的 `recovered` 及暂停数量。另行验证配套配置、外部访问限制和服务健康。

## 3. 恢复与切换

选择 **恢复**，重复填写受信任的参数并指定原卷和新卷。原卷名只用于排除误选。Job 只读挂载归档卷，只向新 PVC 写入。异地恢复时，先将完整的 `snapshot-week-01` 目录放到隔离归档卷根目录。禁止直接写入现用数据目录。

```sh
helm template restore-week-01 "$CHART" -n shop -f week-01.restore.values.json > restore.yaml
```

审阅清单，按上一节步骤设置 `ACTION=restore` 再运行。比对演练与恢复摘要。确认任务全部完成，新卷存在唯一发布的 `delivery.sqlite`，没有 `.vibeone-staging` 残留。新文件系统可能自带 `lost+found`。保留原卷及其配套的服务配置。

切换前核对快照后发生的写入。入口、回调、执行器继续暂停，核对前阻断外部副作用。确认旧写入进程已停止。在完整的[服务部署参数](installer.zh-CN.md)中将 `claim` 改为 `shop-new` 并递增 `revision`。逐项复核其他参数，尤其是镜像。以单副本升级，确认挂载选择正确。开放流量前核验就绪、登录、测试需求和 `instance.restored` 事件。按[恢复后处理](operations.zh-CN.md)核实项目邀请、巡检、回告、执行与结果不明的发布。两份数据不得同时连接同一批外部系统。

需要切回时先停止恢复后的写入进程，核对期间发生的所有变更，再用原始参数、镜像与保留的原卷重新部署。Helm 回退本身无法逆转数据变更。新卷开放写入后必须先明确对账方案才能切回。

## 失败处理与验证范围

恢复任务在校验快照前通过 `.vibeone-staging` 独占目标卷。即使暂时看不到数据库，其他任务也必须停止。如果所有任务结束后该目录仍存在，请保留现场并排查日志，暂缓切换。若校验失败时尚未写入恢复数据，目标卷可保持为空。

任务不重试，执行上限一小时，结束后保留一天。单独保存日志。重复编号或目标非空时先排查，再换新目标。禁止删除 WAL、事务日志或暂存目录来绕过检查。检测到日志时，将原卷交还隔离状态的已批准服务，完成正常数据库恢复后再次干净停机。密钥或摘要不符时比对独立记录，不降级为无签名恢复。

`npm run verify:helm` 本地核对两个打包 Chart。`npm run verify:installer` 验证离线下载。一次性 ARM64 K3s 1.36.1 集群使用 Helm 4.3.3，原卷、归档卷和目标卷均为独立 `local-path` 卷。实测签名备份、校验、演练和恢复成功，错误摘要、重复备份、重复恢复均失败。通过 Traefik Gateway API 的 HTTPS 路径在切换与切回后都能读取 `SHOP-1`。恢复卷事件序号为 2，原卷为 1，原 PVC UID 未变。客户存储、权限、数据量、异地恢复时间及数据损失上限仍需现场验收。
