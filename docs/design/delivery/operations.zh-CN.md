# 实例运维与恢复设计

## 安装

在新私有目录初始化只含引用的项目配置、分开存放的随机密钥和数据目录。渠道密钥按参数启用。禁止打印生成值或覆盖已有实例。离线核对配置、密钥映射和项目数量。可从指定目录挂载凭据，单独配置时可使用独立环境变量。

按 [SQLite WAL](https://sqlite.org/wal.html) 要求采用单写者与本地持久存储。Compose 默认绑定回环。Kubernetes 使用 [Recreate 部署](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#recreate-deployment) 和单个块存储卷，升级时存在中断。网页静态资源与 API 同源。SDK 执行器放在独立可信主机，镜像不携带 Docker 套接字、集群管理员权限、客户密钥或代码库。

## 恢复

通过 [SQLite 在线备份 API](https://www.sqlite.org/backup.html) 在新目录创建一致快照，记录摘要、结构版本与审计序号。验收前验证完整性。快照按客户敏感数据保护，普通校验和只用于发现意外损坏。密钥、配置、执行器仓库另行备份。

恢复只能使用新目录。用单次事务中止在途执行，清空租约和排队提示，暂停未完成的插件投递并标记待核对的流水线请求。在相关项目记录恢复事件。保留原库用于回退，切流前对比回执、审计和上游事件。测试包含在线写入、意外损坏副本、重复目标与重启。

## 监控接入模板

[Prometheus 抓取配置](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)和 [Alertmanager 接收器](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)分别使用不同的挂载凭据与 HTTPS。只有明确标注项目的告警才能进入该项目。按单独事件分组，避免截断导致恢复消息丢失。保留客户现有路由。提供业务告警示例与触发、恢复规则测试。避免以未解决事件数量反复创建新事件。[Kubernetes RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)仅允许读取一个指定 Deployment，由集群管理员绑定身份。用上游校验器离线验证样例。

### 本地真实监控演练

通过可选安装的上游二进制程序单独演练。随机生成凭据与端口，创建临时项目，仅监听回环地址、禁用集群，并在样例的私有副本中替换为本机目标。用上游工具检查实际配置。模拟业务服务中断，验证 Alertmanager 真实投递，再恢复服务，核对同一事件收到经鉴权的恢复通知。通过服务的检查接口验证 Prometheus 近期查询。结束或失败都要停止子进程并清理临时数据。禁止调用部署工具或读取客户配置。

## 运行镜像边界

[npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/#install-strategy) 可能将不同版本的生产包放在各工作区内。[运行镜像](https://docs.docker.com/build/building/multi-stage/) 同时保留生产依赖阶段的根依赖与服务端子目录。排除完整构建目录和宿主机依赖。以受限用户实际加载服务模块，检查两个编程 SDK 都不可解析。在虚拟机配置出口代理时也直接访问回环地址。复用同一挂载目录重建容器，检查原项目和数据仍可用。

## 真实资源验证

为可复现的 Linux 演练，在私有临时目录运行仅采集内存的 [node_exporter](https://github.com/prometheus/node_exporter) 和使用[文件存储的 Loki](https://grafana.com/docs/loki/latest/configure/examples/configuration-examples/)。仅监听回环随机端口。核对真实内存读数。通过 [Loki API](https://grafana.com/docs/loki/latest/reference/loki-http-api/) 写入模拟日志，验证错误阈值可以改变结论、不返回原文、断连不能通过。演练独立于服务进程，结束时停止临时服务。

集群验证采用一次性 [K3s](https://docs.k3s.io/cli/server)，不挂载主机目录、不读取已有集群上下文、不开放外部端口。[导入本地镜像](https://docs.k3s.io/add-ons/import-images)，先对基础清单做服务端预演。若缺少 [ReadWriteOncePod](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) 所需的存储，则仅在演练中替换卷。通过[最小权限示例](../../../deploy/examples/monitoring/role.yaml)为短期凭据开放指定 Deployment 的读取权限。分别验证就绪、副本数降为零和读取其他对象被拒绝。生产基础清单保持独立。

K3s 演练中已复现先建 Service 时的启动冲突。[Kubernetes 服务发现](https://kubernetes.io/docs/tutorials/services/connect-applications-service/)可能注入 `VIBEONE_PORT=tcp://…`，覆盖镜像中的数字端口。Pod 禁用服务环境变量注入，并将应用端口显式设置为声明的端口。保留服务端数字校验。先保留 Service 验证启动，再通过 Service 写入，替换 Pod 后读取。

第二轮仅在一次性虚拟机内安装 [Kubernetes CSI 测试驱动](https://github.com/kubernetes-csi/csi-driver-host-path)。新命名空间使用原始 PVC、Deployment、Service 清单，验证动态绑定、就绪、替换后数据保留和第二个 Pod 被拒。测试驱动仅限演练，客户存储类型、备份和故障转移仍需单独验收。
