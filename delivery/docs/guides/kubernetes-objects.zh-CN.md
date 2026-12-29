# 巡检指定的 Kubernetes 对象

[English](kubernetes-objects.md) · [设计](../design/delivery/kubernetes-objects.zh-CN.md) · [接入配置](connections.zh-CN.md) · [Deployment 发布](kubernetes.zh-CN.md) · [运维](operations.zh-CN.md)

`kubeobject` 按准确身份巡检一个 StatefulSet、DaemonSet、Job 或 PersistentVolumeClaim（持久卷声明，PVC）。已有 Deployment 读取与可选签名镜像发布继续使用 `kubernetes`。只读结果可以阻止验收通过，不能更改工作负载、执行 Job、分配存储或证明应用健康。应同时配置独立 HTTP 业务检查。

## 1. 离线核对完整方案

进入「集成与插件 → 配置接入 → 为新项目配置」，输入 `FLEET`，导入[示例方案](../../deploy/examples/kubernetes-objects.connections.json)后选择「核对方案」。确认十项新增，包括一个 HTTP 端点、四个具名对象、三条定时巡检、一组依赖关系和一个手动演练环境。需由运维人员单独提供四份凭据。试算阶段不访问集群。

也可安装依赖后在交付模块根目录（`delivery/`）使用全新私有实例目录核对，初始化时会生成管理员凭据。预期结果为五个目标、四份待提供的私有文件，配置无错误。启用前先在私有副本中替换全部示例源站、对象名与 UID。

```sh
D=.vibeone/fleet-review
F=deploy/examples/kubernetes-objects.connections.json
npm run -s instance:init -- --project FLEET --dir "$D" --name Fleet --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## 2. 绑定单个对象

管理员进入「基础设施 → Kubernetes 对象」，设置稳定的资源编号、显示名、所属环境与负责人。选择对象类型，填写规范的 HTTPS API 源站（如 `https://cluster.example:6443`）、命名空间、对象名及 `metadata.uid` 中的 Kubernetes [UID](https://kubernetes.io/docs/concepts/overview/working-with-objects/names/#uids)。资源编号是 VibeOne 内部标识，命名空间、名称与 UID 对应 Kubernetes 对象。源站可带一个结尾斜线。禁止路径、参数、片段、内嵌凭据、选择器、任意对象类型和命令。

Job 完成结果的有效期为 1 至 10080 分钟，默认 60 分钟。切换为其他类型时表单会移除此项。项目文件中使用结构化的 `target` 与数值型 `maxAgeMinutes`。StatefulSet、DaemonSet 和 PVC 仅设置对应的 `kind`，省略 `maxAgeMinutes`。

```json
{
  "id": "orders-verify",
  "type": "kubeobject",
  "name": "Orders verification",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://cluster.example:6443",
  "bearer": "ORDERS_JOB_READ",
  "target": {
    "kind": "Job",
    "namespace": "shop",
    "name": "orders-verify",
    "uid": "a2f26148-cce0-4d24-8c69-959a6736b6ef",
    "maxAgeMinutes": 45
  }
}
```

参考[具名读者样例](../../deploy/examples/monitoring/objects-reader.json)，创建专用的命名空间级 Role 和 RoleBinding，仅保留需要的规则。每个账户只授予所属命名空间内一个 `resourceNames` 对象的 `get` 权限。无需 `list`、`watch`、集群发现、Pod 日志、Secrets、命令执行、端口转发或写权限。Kubernetes 读取可能返回含 Pod 模板的完整对象，应保护令牌，避免在工作负载中直接写入敏感环境变量。

| 对象和 API 组 | 命名空间内的资源 | 健康条件 |
| --- | --- | --- |
| StatefulSet `apps/v1` | `statefulsets` | 观测代次与当前一致，期望副本为正，全部就绪、可用且当前与更新副本数一致，当前与目标修订相同。部分分区发布无法满足完整更新条件。 |
| DaemonSet `apps/v1` | `daemonsets` | 观测代次一致，期望节点为正，全部已调度、更新、就绪且可用，不存在不可用或误调度实例。 |
| Job `batch/v1` | `jobs` | 终态 `Complete=True`、成功次数足够、起止有效，未暂停，无失败条件、活跃、终止中或未计数的执行。重试后完成仍可通过。 |
| PersistentVolumeClaim 核心 `v1` | `persistentvolumeclaims` | `Bound`、已绑定卷、满足请求访问模式，报告容量覆盖请求与分配容量，无待处理扩容或属性变更。 |

容量以有符号 64 位范围内的正整数字节精确比对，支持原始字节、`Ki` 至 `Ei`、十进制 `k` 至 `E` 和受限指数形式，例如 `1Gi`、`1024Mi`、`1e9`。无法识别的值或非整数字节判为未知。卷绑定与容量无法证明可用空间、数据完整性、备份或恢复能力。

## 3. 启用并巡检

按[主机启用与回退步骤](connections.zh-CN.md)，在 `destinations`、`previousDestinations` 和 `policies` 核对准确的 `GET` 路径、类型、UID 和 Job 有效期。方案、试算输出和启用历史均应保密。在 `$D/secrets` 对应的私有文件中仅写入令牌值。启动服务前通过 `NODE_EXTRA_CA_CERTS` 配置受信私有根证书，保持 TLS 校验开启。该信任设置影响整个进程。工作台启动时载入令牌，应在过期前完成轮换与重启。网络出口只允许获批目标。

在「资源目录」筛选「Kubernetes 对象」，或搜索 `PVC`、`PersistentVolumeClaim`、`Job`、`StatefulSet`、`DaemonSet`。运维、评审、开发和管理员均可选择「立即检查」。对应的 `POST /api/projects/FLEET/probes/orders-verify` 禁止查询参数，请求体留空或使用 `{}`。每次只发起一个具备身份验证的 HTTPS `GET`，限时 7 秒、JSON 上限 2 MiB、禁止重定向。要求 HTTP 200、`Date` 与当前时钟相差不超过五分钟、无正缓存时间、对象身份一致且 `resourceVersion` 非空。保持主机与集群时钟同步。

明确的未完成更新、Job 失败或过期、卷丢失等情况判为异常。控制器代次滞后、UID 不符、删除中、授权错误、证据不足、状态无法识别、超时或响应无效判为未知。两类结果均阻止放行。同名重建后先核实新对象，再评审并启用新 UID。历史检查不能复用。

## 4. 定时巡检与发布验收

按资源编号添加「定时巡检」。示例每分钟检查三个长期资源，连续三次异常或未知时创建事件，连续两次健康时恢复。「巡检详情」最多展示 24 次采样。Job 完成结果只对应一次执行，仅在过期需要处置时启用定时巡检，间隔应短于有效期，并考虑连续失败阈值。

在 `environments[].checks` 中列出必要资源编号与独立应用检查。受管运行时仍须独立业务证据。定时巡检和依赖关系不会自动加入发布门槛。收到部署回执后逐项手动检查，关联事件恢复后重新检查。检查必须对应本次尝试与配置，并在十分钟内。晋级与确认交付还会重新核算 Job 有效期。归档证据只保留资源配置摘要与类型化汇总，不含集群源站、绑定对象名、UID、负载细节及令牌。

**每次发布都需规划新的 Job。** 在外部预先创建[暂停的 Job](https://kubernetes.io/docs/concepts/workloads/controllers/job/#suspending-a-job)，审批发布前绑定 UID，下发后由授权流水线恢复。Job 报告的开始时间必须严格晚于下发时间，注意秒级时间戳的精度。保留已完成对象直至验收。此前的成功执行、定时采样、暂停中或过期结果均不能作为本次证明。超过有效期时，按获批恢复程序处理并用新 UID 重新规划。读取器不发现 CronJob 子任务，也不恢复 Job。

## 5. 复验隔离 K3s 演练

仅在无客户数据的 Linux K3s 上演练，需具备 `local-path` 存储和本机管理员上下文。命名空间 `vo-object-lab` 必须是新建的。预载可信镜像 `localhost/vo-lab:busybox`，内含支持 `sleep` 和 `true` 的静态 `/bin/busybox`。[演练样例](../../deploy/examples/monitoring/objects-lab.json)设为 `imagePullPolicy: Never`，Pod 以非 root 身份运行，禁用自动挂载令牌，并使用可丢弃的 64 MiB 存储卷声明。长期服务容器将在两小时后退出。请使用全新私有目录，所有文件由同一账号管理。

```sh
set -eu
umask 077
D=$(mktemp -d)
kubectl create namespace vo-object-lab
kubectl -n vo-object-lab create -f deploy/examples/monitoring/objects-reader.json -f deploy/examples/monitoring/objects-lab.json
kubectl -n vo-object-lab rollout status statefulset/vo-orders --timeout=120s
kubectl -n vo-object-lab rollout status daemonset/vo-collector --timeout=120s
kubectl -n vo-object-lab wait --for=condition=complete job/vo-verify --timeout=120s
for item in statefulset/vo-orders daemonset/vo-collector job/vo-verify pvc/vo-data
do
  kubectl -n vo-object-lab get "$item" -o jsonpath='{.metadata.uid}' >"$D/${item#*/}.uid"
done
kubectl -n vo-object-lab create token vo-reader --duration=10m >"$D/token"
NODE_EXTRA_CA_CERTS=/var/lib/rancher/k3s/server/tls/server-ca.crt \
  node --experimental-strip-types scripts/kubeobject-lab.ts "$D"
```

[演练脚本](../../scripts/kubeobject-lab.ts)仅访问 `https://127.0.0.1:6443`，使用受信任的本地 CA 和仅可读取四个具名对象的短时令牌。隔离 arm64 K3s v1.36.1+k3s1 实测输出四行 `PASS`。各项均验证了正常读取、UID 不符、无效令牌被拒，以及请求前跳过其他对象名和命名空间。独立签名镜像演练见 [Deployment 回滚](k3s-deployment-lab.zh-CN.md)。确认命名空间由本次演练创建后，停用令牌、安全清理私有文件，仅移除演练命名空间。

```sh
kubectl delete namespace vo-object-lab
```
