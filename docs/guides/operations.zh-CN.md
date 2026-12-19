# 部署、观测与恢复 VibeOne

[English](operations.md) · [安装](install.zh-CN.md) · [Compose 与 Helm 向导](installer.zh-CN.md) · [接入](integration.zh-CN.md) · [连续性设计](../design/delivery/operations.zh-CN.md)

## 部署前提

每个企业数据卷只运行一个网页服务进程。SQLite 使用 WAL，采用本地文件系统或有可靠文件锁的独占块存储。避免共享网络文件系统和多副本并发写入。升级需要停机窗口。按实例、凭据、存储、备份和执行器主机隔离企业。由基础设施落实访问日志、加密、数据保留和重要事件的独立备份。数据库管理员有能力修改应用审计历史。

站点根路径由反向代理提供 HTTPS，保留外部 Host（含非标准端口）和 Origin。限制后端直连，禁用私有响应缓存，避免记录 Cookie、授权头、OIDC 回调参数和 Webhook 正文。按可信目标设置出站策略，保护内部探测地址。`/healthz` 检查进程存活，`/readyz` 尝试读取数据库。两个端点都不能反映外部集成是否可用。

## Linux 主机

按照 [systemd 或 PM2 安装指南](host-install.zh-CN.md)在本机回环地址运行工作台。使用独立账号区分工作台实例与[业务发布接收端](runtimes.zh-CN.md)。

## Compose 部署

先创建并检查[实例](install.zh-CN.md)。[服务镜像](../../Dockerfile)提供打包后的网页和 API，编码执行器单独运行。[Compose 文件](../../compose.yaml)只读挂载配置和凭据，可写挂载数据库目录。以有文件权限的非 root 用户执行下列命令。默认仅映射到本机。

```sh
export VIBEONE_INSTANCE="$PWD/.vibeone/company"
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
export VIBEONE_ORIGIN=https://delivery.example
docker compose config --quiet
docker compose up --build -d
curl -fsS http://127.0.0.1:4318/readyz
```

先替换实际对外地址。本机访问可不设 `VIBEONE_ORIGIN`。`VIBEONE_HOST_PORT` 可调整主机端口。同机部署多个企业时使用独立的 Compose 项目名、端口、域名和目录。不得向此容器挂载模型密钥或 Docker 套接字。

在 `npm ci` 完成后，可用具有本地 Linux 容器引擎权限的非 root 账号运行 `bash scripts/test-container.sh` 和 `bash scripts/test-compose.sh`，需要 Docker Compose v2 或更高版本。后一个脚本构建独立临时服务，通过回环地址创建测试需求，替换容器后再读取原需求。退出时清理测试项目、临时镜像标签与凭据。

## Kubernetes 部署

安装 `kubectl` 后运行 `npm run verify:kubernetes`，在本机离线渲染并检查基础清单。保留 `enableServiceLinks: false` 和显式数字端口 `VIBEONE_PORT`，避免[服务环境变量](https://kubernetes.io/docs/tutorials/services/connect-applications-service/)将端口覆盖成 URL。应用请求需携带外部 Host，测试内部 Service 时也要保留。

准备独立命名空间、有权管理这些资源的身份、支持 `ReadWriteOncePod` 的 CSI 驱动和私有镜像仓库。核对 [Kustomize 基础清单](../../deploy/kubernetes)，包含 20 GiB 数据卷、单副本、`Recreate`、80 端口内部服务、禁用自动挂载服务账号令牌及只读根文件系统。通过已批准的流水线构建并发布不可变镜像。应用前替换占位镜像。以下示例在本地生成清单，从私有实例目录读取配置。妥善保管生成的凭据，禁止提交。

```sh
umask 077
export INSTANCE="$PWD/.vibeone/company"
export IMAGE='registry.example/app@sha256:REPLACE_WITH_APPROVED_DIGEST'
mkdir "$INSTANCE/manifests"
cp deploy/kubernetes/{data,service,kustomization}.yaml "$INSTANCE/manifests/"
kubectl set image --local -f deploy/kubernetes/server.yaml "server=$IMAGE" -o yaml > "$INSTANCE/manifests/server.yaml"
kubectl kustomize "$INSTANCE/manifests" > "$INSTANCE/server.yaml"
kubectl create configmap vibeone-settings --dry-run=client -o yaml \
  --from-literal=origin=https://delivery.example \
  --from-file=project.json="$INSTANCE/project.json" > "$INSTANCE/settings.yaml"
kubectl create secret generic vibeone-credentials --dry-run=client -o yaml \
  --from-file="$INSTANCE/secrets/" > "$INSTANCE/credentials.yaml"
```

审查渲染结果后将配置、凭据和服务部署到指定命名空间。建议通过密钥管理服务提供凭据，避免保留凭据清单。另行配置入口与 TLS。确保 UID/GID 1000 可访问挂载目录。放行批准的出站目标并按需配置信任根，轮换凭据后重启。[可选的探测角色](../../deploy/examples/monitoring/role.yaml)不应默认授予工作台。

验收存储类型前，在隔离的预发布命名空间检查卷声明是否以 `RWOP` 绑定、服务能否就绪和替换 Pod 后测试记录是否保留。首个 Pod 正常运行时，请求同一卷的第二个测试 Pod 应无法调度。请在测试替换前删除第二个 Pod。这项演练仅使用可丢弃的测试数据。

在 ARM64 K3s 1.36.1 上用 [CSI 样例驱动](https://github.com/kubernetes-csi/csi-driver-host-path) 实测原始清单。20 GiB 卷声明按 `ReadWriteOncePod` 绑定，调度器拒绝了第二个 Pod。替换后，通过 Service 从新 Pod 读取了原需求。这项测试覆盖演练环境中的挂载排他性和重启行为。实际容量、持久性和灾难恢复需在目标存储上另行验收。

## 接入运维资源

参考[项目示例](../../deploy/examples/project.json)的 `resources`，为每项资源配置稳定编号、归属人和环境。`environments[].checks` 必须引用同环境资源。同一个物理发布目标只用一个项目及环境组合，平台外的发布并发由流水线控制。检查可按需执行或配置定时巡检，用户不能输入任意命令、SQL 或目标地址。无法解析出可信结果时，不能通过上线观察。

| 类型 | 检查内容 |
| --- | --- |
| `http` | 连通性接受 2xx。生产环境还须明确配置[业务响应验收](business-checks.zh-CN.md)，要求 HTTP 200 且值精确匹配。禁止重定向。 |
| `tls` | [网关证书](domain-health.zh-CN.md)。在 443 端口校验单一域名和有效期，默认至少剩余 30 个完整日。 |
| `dns` | [核对解析](domain-health.zh-CN.md)。通过主机已配置的解析器验证 A、AAAA 或 CNAME 全量匹配。 |
| `node` | [Linux 主机容量](node-capacity.zh-CN.md)。默认内存下限为 5%，可指定一个挂载点，核对可写标记并分别设置内存、磁盘和 inode 下限。 |
| `runtime` | [鉴权发布状态](runtimes.zh-CN.md)。核对策略指纹、当前版本摘要、流量分配和服务健康。 |
| `kubeobject` | 使用固定 HTTPS 源站、UID 和具名 get 令牌读取[指定 StatefulSet、DaemonSet、Job 或 PVC](kubernetes-objects.zh-CN.md)。 |
| `kubernetes` | GET 单个指定 Deployment。代次一致，期望副本数大于零，总数、更新、就绪、可用副本数都等于期望值。 |
| `postgres` | 校验证书的 TLS 连接，只读会话下固定执行 `SELECT 1 AS health`。使用受限数据库账号。 |
| `mysql` | 验证 TLS，默认 3306 端口。使用无业务表权限的账户执行固定的 `SELECT 1 AS health`。 |
| `redis` | 验证 TLS，默认 6379 端口。具名 ACL 用户仅需 `+ping`，不读键、不发送客户端元数据。 |
| `search` | 使用监控凭据查询 Elasticsearch 或 OpenSearch 的 `/_cluster/health`，默认要求绿色。仅在允许缺少副本时将 `minimum` 设为 `yellow`。 |
| `tempo` | 通过 Tempo TraceQL 的 `/api/search` 查询，可指定租户。默认 15 分钟内允许 0 条异常。通过时要求查询任务数大于零且全部完成。 |
| `prometheus` | 瞬时查询近期的标量或向量，或对部署后的原始样本、窗口覆盖和序列数进行[连续验收](prometheus-window.zh-CN.md)。`gte` 检查最小值，`lte` 检查最大值。 |
| `loki` | 在配置的窗口内统计流查询命中数，最多取 `maxLines + 1` 条，不保存日志原文。 |

在「接入配置」中选择基础设施。需要凭据的资源在部署主机单独提供，TLS 和 DNS 检查无需凭据。MySQL 和 Redis 使用独立账号、与证书匹配的域名和 TLS 1.2 以上版本。将内部 CA 加入受信任根证书，或以只读形式挂载其公开 PEM 文件，启动服务前设置 `NODE_EXTRA_CA_CERTS`。不要提供私钥或关闭证书校验。数据库检查期限为 5 秒。

搜索集群的 `scheme` 选择 `ApiKey` 时提供已编码的 Elasticsearch API 密钥，兼容网关可使用 `Bearer`。两者的 `bearer` 均只填密钥引用。Tempo 只读令牌仅可访问指定租户，网关也要执行相同的限制。查询条件及下载的方案中都不要携带敏感数据。`windowMinutes` 为 1 至 1440 分钟，`maxTraces` 可允许 0 至 99 条异常，多取一条判断超限。不完整的查询不能通过。采样和数据延迟可能掩盖故障，需另配独立的业务检查。

使用普通用户和独立临时目录复现演练。将 MySQL 8.0.42、支持 TLS 的 Redis 8.10.3 和 OpenSSL 加入 PATH，运行 `npm run verify:databases`，初始化临时数据库，核对密码与错误证书，结束后停止两个服务。在 Linux 把 Tempo 3.1.2 加入 PATH，运行 `npm run verify:tempo` 验证模拟 OTLP 异常和租户隔离。解压不含插件的 [OpenSearch Core](https://opensearch.org/downloads/) 3.10.1 到临时目录，运行 `npm run verify:search -- /path/to/disposable/opensearch`。演练只监听回环地址，更改临时空索引的副本数量。测试 [Elasticsearch 9.6.0](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/install-elasticsearch-from-archive-on-linux-macos) 时，另行解压原版 Linux 发行包，运行 `npm run verify:search -- /path/to/disposable/elasticsearch --elastic`，还会验证无效 API 密钥被拒绝，并签发仅监控权限的短时密钥。详见[探测设计](../design/delivery/data-services.zh-CN.md)。

## 监控与值班响应

- Prometheus 使用专用 `metricsKey` 作为 Bearer 抓取 `GET /api/metrics/SHOP`。[抓取样例](../../deploy/examples/monitoring/prometheus.yml)与[告警规则](../../deploy/examples/monitoring/orders.rules.yml)中的域名需替换，仅合并所需任务。指标按固定维度统计需求、收件、执行器可用性、执行、事件级别、订阅投递、部署尝试和资源健康，不含客户文本及成员编号。建议针对持续的 `vibeone_pending_dispatches{state="uncertain"}` 告警，处置前先核查真实流水线。

- 同一项目抓取可[监控事件处置与 UTC 整改期限](response-metrics.zh-CN.md)。可选的值班工作量告警只能发往独立外部接收器，禁止进入下方的事件上报入口。

- 把 [Alertmanager 示例](../../deploy/examples/monitoring/alertmanager.yml)中的 `vibeone-shop` 子路由和接收器合并到现有路由树。示例的根接收器会丢弃未匹配告警，务必保留企业现有根路由和升级机制。使用独立 `alertKey` 将 [v4 告警组](../../deploy/examples/alert.json)发送到 `/api/hooks/SHOP/alerts`。开启 `send_resolved`，每组最多 100 条且小于 512 KiB。每个项目使用各自的地址和密钥，VibeOne 根据鉴权后的路径隔离项目。

- 设置 `vibeone_environment`、`vibeone_resource`，已知需求时再加 `vibeone_requirement`。未知编号不会自动关联，需检查并手工关联受影响的需求。未解决的事件若匹配需求、环境或检查项，都会阻止确认交付。按指纹和 `startsAt` 关联触发与恢复。运维可认领和转交跟进，需收到匹配的已鉴权恢复通知才会关闭。如通知丢失，应向源系统核实并重投真实恢复通知，恢复后重新执行全部检查。

- 需要本机联调时，将 `prometheus`、`promtool`、`alertmanager` 和 `amtool` 安装到 PATH。`npm run verify:monitoring` 使用临时凭据和本机服务，在样例配置副本中替换为本机目标，模拟故障并验证恢复。使用无特权账号配合 PostgreSQL 工具与 OpenSSL 运行 `bash scripts/test-postgres.sh`，可验证固定数据库探测。

- 在 Linux 上将 [node_exporter](https://github.com/prometheus/node_exporter) 和 [Loki](https://grafana.com/docs/loki/latest/reference/loki-http-api/) 加入 PATH 后运行 `npm run verify:resources`。已在 ARM64 上用 1.11.1 和 3.7.2 版本验证。演练在回环地址启动临时服务，读取内存指标、向临时日志库写入一条模拟错误并检查两个阈值。还会检查响应、探测记录和审计备注不含日志原文，停掉两个服务后均返回未知。演练不使用企业配置。

## 备份与恢复

Kubernetes 数据卷请使用[卷签名备份、演练与切换指南](claim-recovery.zh-CN.md)。下方命令在受信任的主机执行。

在持有数据卷的主机上运行以下命令，使用 SQLite 在线备份接口。每次使用新的目标目录。对快照执行加密、访问控制和保留策略。清单与 SHA-256 校验值可检测损坏，可信清单需要独立保存并验证来源。快照包含私密消息和代码证据。密钥、配置、源仓库与执行器检出需分别备份。

```sh
npm run backup -- --from .vibeone/company/data --to .vibeone/snapshots/first
npm run restore -- --from .vibeone/snapshots/first --to .vibeone/recovered/data
```

1. 暂停入口流量和执行器。仅从可信快照恢复到新目录，保留原数据库。工具会检查完整性、记录恢复事件、中断未结束执行、清除租约、暂停待投递订阅，并将待回执发布标记为结果不确定。

2. 检查快照审计序号与暂停数量。逐一核对快照后的上游消息、流水线尝试编号、活动事件、订阅和工作区 Git 树。发送回执或重试投递前复核原尝试。禁止同时启动两套连接同一客户系统的活动实例。

3. 停止旧服务后，将 `VIBEONE_DATA_DIR` 或数据卷挂载指向验证过的恢复目录，使用匹配配置和凭据，启动单个服务。检查就绪状态、成员权限、最新时间线和一次测试探测后再开放流量。`--instance` 始终读取指定实例下的 `data/`。

## 持续巡检

在「接入配置 → 基础设施 → 定时巡检」引用已登记的资源，也可在同一方案新增资源。设置间隔、级别、连续触发和恢复次数，无需另配凭据。在主机上核验并启用方案。也可将以下对象放入项目的 `monitors` 数组。`id` 在该数组中唯一，与资源编号相同。

```json
{"id":"orders-ready","interval":60,"failures":3,"recoveries":2,"severity":"warning"}
```

服务最多同时检查 12 个目标，避开同一资源的人工检查。间隔可选 30、60、300、900、3600 秒，两种阈值均为 1 至 10 次。未知与异常都累计触发次数，同一规则只创建一个活动事件。仅连续健康可恢复。间隔超过两个周期重新计数。发布预览与观察仍需人工执行检查，关联的未解决事件会阻止确认交付。

在资源目录查看最近 24 次结果、时间和耗时。`vibeone_resource_monitors{state=...}` 指标按 `healthy`、`unhealthy`、`unknown`、`waiting`、`paused` 和 `late` 统计规则数量。延迟表示超过下次计划时间一个检查周期。持续延迟时排查服务与容量。可通过 `incident` 订阅状态变化。避免和 Alertmanager 针对同一故障重复告警。

运维可填写原因暂停 15、30、60、120 或 480 分钟。暂停保留活动事件。从备份恢复后逐项核对已有巡检并手动恢复。规则调整或停用后，原有事件可能失去关联。先核验实际恢复情况再手动解决。参见[设计](../design/delivery/monitor.zh-CN.md)。

## 资源依赖和发布影响

在「接入配置 → 基础设施」添加资源依赖，填写已登记的使用方资源编号和它的直接依赖。例如网关 `gateway` 使用 `orders-api`，后者依赖 `db` 与 `cache`，添加两条关系后在主机核对启用。等效的可选项目属性为 `"dependencies":[{"id":"gateway","dependsOn":["orders-api"]},{"id":"orders-api","dependsOn":["db","cache"]}]`。无需填写凭据或端点。删除资源时一并更新或移除引用。每个使用方最多有 50 项直接依赖，每个项目最多登记 500 个使用方。

打开「资源目录 → 资源依赖」。选择 `db` 即可查看直接使用方和可能受影响的发布环境。沿路径回溯必需检查，查看所有直接与间接使用方及负责人，跳转至占用环境的需求、巡检事件或手动检查。浏览器后退可返回上个资源。只沿已配置的依赖追溯，支持跨环境共享设施，遇到环路只访问一次。每个环境展示一条最短路径。不能据此确认根因或批准发布。必需的检查仍须属于发布环境。见[设计](../design/delivery/topology.zh-CN.md)。

## 备份签名与恢复演练

在可信主机准备独立的加密存储目录，为私有副本、迁移和日志留足空间。给备份进程准备独立的 Ed25519 私钥 PEM（PKCS#8、无口令、仅属主可读写 0600），放在受控存储中。为恢复人员独立预置公钥 PEM（SPKI）。两者都放在快照目录之外，网页服务不需要持有。将返回的 `sha256`、创建时间、预期签名公钥及最后审计序号另存到受保护清单。将 `SAVED_HASH` 换为已留存的 64 位小写十六进制摘要。

```sh
npm run backup -- --from /srv/team/data --to /vault/team-001 --sign-key /private/snapshot.pem
npm run backup:verify -- --from /vault/team-001 --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH --scratch /private/staging
npm run backup:drill -- --from /vault/team-001 --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH --scratch /private/staging
# Only for an authorized recovery
npm run restore -- --from /vault/team-001 --to /srv/recovered --verify-key /trusted/snapshot.pub --sha256 SAVED_HASH
```

快照目录只放 `delivery.sqlite`、`manifest.json` 和分离签名 `manifest.sig` 三个独立普通文件。校验检查签名、摘要、SQLite 完整性、外键、结构版本和审计位置。演练还会执行正式迁移与暂停检查，不启动服务、不联系外部系统。两条命令都使用新临时副本，正常退出时清理。默认使用系统临时目录，可通过 `--scratch` 指定。异常中止或磁盘故障后检查私有残留文件。历史无签名备份需要先独立确认来源，再省略 `--verify-key`。新签名备份务必显式提供公钥，防止签名被删除。签名不提供加密或时效保障。

在 `recovered.held` 中，`deliveries` 包含中断的渠道反馈次数，另以 `feedback` 单列。`credentials` 统计撤销登录密钥或邀请码的项目邀请账号数量。恢复前先核对外部变更、发布尝试、暂停的巡检和投递结果。按需重发邀请。单独记录实际恢复时长、最终审计位置与数据缺失区间。`elapsedMs` 只表示本次本机检查耗时。参见[恢复检查](../design/delivery/backup-check.zh-CN.md)。

## 验证 0.2.0 升级

使用已验证的原始发行包。独立核对版本来源和校验和，解压到独立空目录。进入旧版源码目录运行 `npm ci --workspace=@vibeone/server --ignore-scripts` 安装其服务依赖。随后在新版本源码目录安装本版依赖，在隔离主机执行以下命令。旧代码以当前账号的权限执行，禁止指定不可信目录。

```sh
npm run verify:upgrade -- --previous /trusted/0.2.0/VibeOne
```

本次用原始 `f592aa0` 发行包生成结构版本 4 的实例，含 6 名配置成员、9 项需求、17 条业务记录、117 条审计事件与 1 份已交付档案。原地升级到结构版本 6（含列表索引回填） 和从旧无签名快照恢复，历史业务原行、计数器与审计条目均一致。两条路径均验证匿名访问拒绝、授权读取交付凭证、新邀请、重启与旧版拒绝打开新库。小样本不能用于估算客户停机时长。

生产升级需在获准环境用近期备份和匹配的私有配置演练。记录恢复点，暂停收件和执行器，核对在途发布，停掉唯一写入服务，完成最后一次备份和校验。只启动一个新版本实例。开放流量前检查就绪状态、成员、外部接入和一份已知档案。若需回退，先停止新写入并保留现场，使用匹配的旧版本把旧快照恢复到新目录。重新接入前，核对快照之后产生的写入和外部影响。

## 单进程写入的容量演练

在目标硬件规格的隔离机器上使用已安装依赖的干净源码和私有本地临时目录运行 `npm run verify:load`。命令在独立 Node 工作线程里创建本机回环服务、临时凭据、磁盘 SQLite 数据库和各阶段合成记录，不连接已有实例及外部服务。初始数据可选 100 至 25000 条，客户端数 1 至 64，每端 1 至 32 轮，总轮次最多 240。可选 `--p95-ms` 在全体请求第 95 百分位超过指定毫秒数时返回失败。

```sh
npm run verify:load -- --size 5000 --clients 16 --cycles 4
npm run verify:load -- --size 20000 --clients 32 --cycles 6
```

客户端收到响应后才继续。每轮访问工作台、进行中与个人列表、评审队列、发布队列、搜索、待排期、详情，写入评论、CloudEvents 收件并重放两种写入。计时前先预热一轮，写入总数包含预热时的两条唯一记录。多次核对请求总数、分操作延迟分布、事件循环延迟与最终数据库完整性。本测试不涵盖网络距离、TLS 终止、厂商调用、大附件、后台任务、持续开放负载或独立运维验收。

Apple M4 ARM64、macOS、Node 22.22 和 SQLite 3.50.4 上，`73a7d6e` 的 5000 条基线测试 p95 为 434.02 毫秒。`f579534` 的队列优化连续复测三轮，每轮 704 个请求，p95 为 21.29 至 22.51 毫秒，每秒 1168 至 1209 个请求。每轮各持久化 65 条唯一评论与工单。测试数据库从 24.74 MB 增至 28.04 MB。另一组 2 万条、32 并发、2112 个请求的测试中，p95 为 108.09 毫秒，最大值约 1136 毫秒，每类写入 193 条。参见[负载与限制](../design/delivery/load.zh-CN.md)。以上本机结果不能作为容量承诺。

### 单独核对首次进入工作台的耗时

以下选项使用 0.3.1 出包后新增的负载工具，请从审阅过的工作区运行。0.3.1 安装包内源码支持上文基础演练。两组保持服务代码和锁文件一致，并交换顺序重复测量。默认 `direct` 按原流程预热一个客户端。`pooled` 另行并发访问 `/healthz`，逐个确认首轮工作台请求使用互不重复、已建立的连接。

```sh
npm run verify:load -- --size 20000 --clients 32 --cycles 6 --start direct
npm run verify:load -- --size 20000 --clients 32 --cycles 6 --start pooled
```

比较 `workspace.openingMs` 和 `workspace.subsequentMs`，客户端计时含响应解码。只测一轮时后续分布为 `null`。连接池准备成本另见 `workspace.preparationMs`。`server.connectionSinceStartMs` 记录服务端新连接事件相对开始信号的时间，无新连接时为 `null`。`server.workspaceRequestToFinishMs` 从服务端识别请求计到写完响应，不含之前的排队和之后送达客户端的时间。禁止相减分位数或只保留复用连接的结果。

按现场约定用 `--opening-p95-ms`、`--subsequent-p95-ms` 与 `--p95-ms` 分别限制首轮、后续和全体请求的 p95，取 1 至 60000 的整数毫秒。后续上限至少需两轮。任一指定上限被突破时，工具保留 JSON 结果并返回失败。以上两组测试不会预热或修改实际企业网关。

### 经本机 TLS 入口演练实际代理程序

工作区新增 `--gateway nginx` 和 `--gateway traefik` 选项。请使用一次性主机、`PATH` 中可信的网关程序和支持 `-addext` 的 OpenSSL。先阅读[主机 HTTPS 设置](host-proxy.zh-CN.md)，以非特权账号运行代理检查。只装了一种网关时，可将 `loopback` 换成 `nginx` 或 `traefik`。

```sh
VIBEONE_HOST_PROXY_LAB=loopback node --experimental-strip-types --test \
  tests/host-proxy.test.ts tests/load-lab.test.ts
npm run verify:load -- --gateway nginx --start direct --size 5000 --clients 16 --cycles 4
npm run verify:load -- --gateway traefik --start direct --size 5000 --clients 16 --cycles 4
```

再将 `--start` 改成 `pooled` 运行同一负载。每次使用单独的测试站点和临时证书，严格核对服务名，只监听本机非特权端口。演练调用所选网关程序，不改当前站点配置。NGINX 测试使用一个工作进程。直连 HTTP 对照组的 `gateway` 为 `null`。记录版本、首轮与后续分布、连接池准备时间，以及单列的服务端连接事件数。客户端的复用范围仅到代理为止，代理可能另建上游连接。不同网关和版本需分别测量。

`seconds` 只统计计时请求，`shutdownAndVerificationMs` 从最后一次响应结束开始计时，包含释放客户端、停止临时网关、关闭服务、重开数据库并执行校验。两项均不含初始造数、网关启动、预热和临时目录清理。使用报告前请复核退出状态与 `integrity`。
