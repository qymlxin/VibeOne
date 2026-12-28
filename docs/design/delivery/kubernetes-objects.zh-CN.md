# Kubernetes 指定对象只读巡检

## 范围与依据

保留现有 Deployment 检查和可选的签名镜像接收器。每个只读 `kubeobject` 资源只登记一个对象。[StatefulSet](https://kubernetes.io/docs/reference/kubernetes-api/apps/stateful-set-v1/) 适用于有序服务，[DaemonSet](https://kubernetes.io/docs/reference/kubernetes-api/apps/daemon-set-v1/) 可覆盖各节点采集器，[Job](https://kubernetes.io/docs/reference/kubernetes-api/batch/job-v1/) 可用于发布核验，[PersistentVolumeClaim（持久卷声明，PVC）](https://kubernetes.io/docs/reference/kubernetes-api/core/persistent-volume-claim-v1/)用于申请存储。受管部署目标原有的独立业务检查要求继续生效。

参考 [kubectl rollout status](https://github.com/kubernetes/kubectl/blob/master/pkg/polymorphichelpers/rollout_status.go) 及 Argo 的 [StatefulSet](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_statefulset.go)、[DaemonSet](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_daemonset.go)、[Job](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_job.go) 和 [PVC 检查](https://github.com/argoproj/gitops-engine/blob/master/pkg/health/health_pvc.go)。本次发布核验要求所有目标副本或节点均完成更新。分区发布或主动保留旧版本可能符合业务意图，但不能证明全量更新完成。

## 授权与时效

必须登记唯一 HTTPS API 源站、命名空间、对象类型、名称、[唯一标识 UID](https://kubernetes.io/docs/concepts/overview/working-with-objects/names/#uids) 和部署主机上的令牌引用。检查请求不能提交 API 路径、查询参数、服务账户凭据、清单或命令。[基于角色的访问控制（RBAC）](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources)每条规则仅允许 `get`，并用 `resourceNames` 限定一个名称。不发现集群，不列举、监听资源，不读取容器日志和 Secret，不进入容器、不转发端口、不修改资源。同名重建后必须重新绑定。

只按固定映射生成 API 路径。一次鉴权 GET 获取[最新资源版本](https://kubernetes.io/docs/reference/using-api/api-concepts/#resource-versions)，不带 `resourceVersion` 参数，禁止重定向，七秒超时，限制 JSON 大小。只接受 HTTP 200、新鲜响应、匹配的 API 组及版本、类型、命名空间、名称、UID 和非空资源版本号。API 故障、响应或控制器版本滞后、对象身份缺失、正在删除、未知状态、格式有误或信息不全记为未知。明确的失败状态记为异常。二者均不得通过。摘要不含对象标识、路径、上游消息、令牌、容器模板或卷名。

## 健康与发布判断

- `StatefulSet` 要求控制器观测到当前代次，目标副本数为正，总数、就绪、可用、当前版本及已更新数量均达标，当前修订与目标修订一致。`DaemonSet` 要求观测代次一致，目标节点数为正，已调度、已更新、就绪、可用均达标，无不可用或误调度节点。

- `Job` 必须达到[完成终态](https://kubernetes.io/docs/concepts/workloads/controllers/job/#terminal-job-conditions)，成功数达标，无暂停或失败条件，无活动、终止中及待计数任务，开始与完成时间合理。`maxAgeMinutes` 控制完成后的有效期，1 至 10080 分钟，默认 60。发布时再次计算时效，并要求任务在本次下发后启动。此类场景可预建暂停的具名 Job，绑定 UID，待下发后由外部流水线恢复执行。观察期内保留已完成对象。不发现 CronJob。

- `PersistentVolumeClaim` 必须为 Bound，具有实际卷绑定、所需访问模式和足量已报告容量。对可识别的 [Kubernetes 数量格式](https://kubernetes.io/docs/reference/kubernetes-api/definitions/quantity-resource/)精确比较。扩容或修改未完成、卷丢失、未知条件均不可通过。卷已绑定无法证明剩余空间或数据完整性。

- 沿用手动及定时权限、事件阈值、回执后十分钟有效期、恢复后复核和发布目标版本约束。健康证据保留资源配置摘要及按类型限定的汇总数据。定时读数不能代替本次发布的手动观察。

## 界面与验收

在「基础设施」增加可搜索的「Kubernetes 对象」卡片。先填写四项资源归属字段，再选择类型、HTTPS 源站、命名空间、对象名称和 UID，只有 Job 展示完成有效期。表单提示单对象只读权限和凭据交接。切换类型后移除隐藏的策略值。资源目录、搜索、依赖关系、巡检详情和观察记录可辨识实际对象类型。沿用加载、空状态、重试、错误和键盘焦点。先在桌面及 320 像素下验证独立原型的明暗主题，再实施界面。

自选隔离 K3s 验收使用独立命名空间和离线 BusyBox 镜像。由管理员另行创建临时资源。测试进程只接收短期只读令牌、信任根及预期 UID，固定读取本机 API，无部署或修改权限。定向验证完整、失败、过期、权限拒绝、同名重建、事件恢复及证据脱敏。

### 资源目录中的过期提示

工作区刷新后，过期的手动健康结果使用现有琥珀色 **已过期** 徽标。保留时间信息，在定时巡检上方提示重新检查，历史记录继续显示检查当时的状态。Job 摘要展示实际 UTC 完成时间，避免归档后相对时间产生误解。在窄屏验证较长时间文本与键盘焦点。
