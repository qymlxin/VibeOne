# 用 Compose、Helm 或 Linux 服务准备企业部署

[English](installer.md) · [企业实例与身份](install.zh-CN.md) · [交付包](pilot.zh-CN.md) · [备份与恢复](operations.zh-CN.md) · [设计](../design/delivery/installer.zh-CN.md)

离线打开已核验的 `install.html`，或以管理员身份进入**集成与插件 → 安装 VibeOne**。向导只在本机生成参数文件，不连接部署目标。凭据只填对象名。下载文件和企业实例放在源码及已核验包之外。返回或刷新将清空草稿。

1. 通过[新实例向导](install.zh-CN.md)设置成员与评审策略。私有实例只初始化一次，运行 `instance:check`。按已批准的备份流程配套保管 `project.json`、`secrets/` 和数据库。不要在真实实例目录启动开发服务。

2. 为企业选择独占的小写域名，如隔离网络的 `desk.corp.test`，实例名称示例为 `shop`。国际化域名使用批准的 ASCII 形式，例如 `xn--fiqs8s.test`。安装向导会核对 URL 解析结果是否仍为原域名。由可信网关终止 HTTPS，在站点根路径保留原始 `Host`，认证前阻断明文或跳转 HTTPS。企业登录回调来源使用批准的站点。访问业务接口时主机名不符，应用会返回 403，代理也可能提前拒绝。

3. 替换所有示例值。Compose 可使用已核验交付包 `manifest.json` 中的镜像标签或仓库清单摘要。Kubernetes 使用仓库全路径及已批准的 `@sha256:…` 仓库清单摘要。本地 Docker 镜像 ID 和压缩包校验值各有用途，不能替代仓库清单摘要。镜像平台需与目标一致。

4. 在预览页核对内容、确认并下载。部署主机需用本地工具复核。每个实例只启动一个工作台服务，编码执行器和部署接收端放在各自独立的授权主机。

## Linux 主机

在向导选择「Linux 主机」。第一次进入会带入当前实例名、域名和端口。此后主机与容器草稿分别保留。选择 systemd 或 PM2，核对 Node.js 路径并下载服务文件。需要时再选 NGINX 或 Traefik，下载相同主机参数的入口文件。更改共用参数后，两份都应重新生成并用已信任源码复核。

按 [Linux 主机指南](host-install.zh-CN.md)构建服务、设置权限并复核管理器。仅在同机专用入口且只有一个站点时使用 [HTTPS 配置](host-proxy.zh-CN.md)。Traefik 检查访问已启动的服务，需要信任其证书链。NGINX 命令检查已安装配置。两者均不启动服务。安装页不保存证书或私钥。

## Docker Compose

在批准的 [Compose 文件](../../compose.yaml)所在目录操作。使用有权管理本实例的非 root 账号和干净的终端。按实际情况修改路径和项目名。下载文件只含镜像、HTTPS 来源和本机回环端口。终端中已存在的变量可能覆盖文件内容。

```sh
unset VIBEONE_IMAGE VIBEONE_ORIGIN VIBEONE_HOST_PORT
export VIBEONE_INSTANCE="$HOME/vibeone-shop/company"
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
docker compose --env-file "$HOME/plans/shop.compose.env" -p shop -f compose.yaml config
```

复核最终镜像、实例挂载来源、`127.0.0.1` 端口和外部来源。审批并[核验本地镜像](../../deploy/pilot/README.zh-CN.md)后启动，禁用现场构建和拉取。日常操作沿用相同的环境设置及 Compose 项目名。

```sh
docker compose --env-file "$HOME/plans/shop.compose.env" -p shop -f compose.yaml up --detach --wait --no-build --pull never
```

## Kubernetes 与 Helm

使用源码包中的 [Chart](../../deploy/helm/vibeone)。离线[参数样例](../../deploy/examples/helm/values.json)使用虚构摘要。实际参数文件在包外妥善保管。安装 Helm 和 kubectl 后可先在本机离线验证。`verify:helm` 会打包 Chart，检查三种入口并尝试错误参数。

```sh
npm run verify:helm
VALUES="$HOME/plans/shop.values.json"
CHART=./deploy/helm/vibeone
helm lint --strict "$CHART" -f "$VALUES"
helm template shop "$CHART" -n shop -f "$VALUES"
```

### 选择一个入口

- `internal` 只创建 ClusterIP。通过已批准的反向代理连接 `vo-shop` Service 的 80 端口。

- `ingress` 创建 [networking.k8s.io/v1 Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)。核实控制器类和站点专用的 `kubernetes.io/tls` Secret。在控制器端确认明文流量与证书策略。

- `gateway` 创建 [Gateway API v1 HTTPRoute](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/)，引用本命名空间已有的 Gateway。指定准确的 HTTPS 监听器名称。检查监听器、允许的路由、证书、父资源状态、`Accepted` 和 `ResolvedRefs`。Chart 不会创建 Gateway、DNS 记录或证书。

### 先准备外部资源

由授权运维人员确认集群上下文、专属命名空间、访问策略、出站范围、[Secret 保护](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)和备份策略。以下示例使用已批准的空命名空间 `shop` 及默认资源名。生产环境优先使用已有的凭据管理服务及带版本的对象。`create` 示例仅适用于新建环境。Helm 交付记录也需限制访问。

ConfigMap 只含 `project.json`。应用 Secret 每个键对应一个凭据文件，镜像拉取需要另一个专用 Secret。为实例准备独占[数据卷声明](../../deploy/kubernetes/data.yaml)。确认默认存储类支持 ReadWriteOncePod 和可靠文件锁，UID 和 GID 1000 可访问对应挂载。只复用 PVC 清单，不要让 Kustomize 再创建访问同一数据的第二个 Deployment。

```sh
kubectl config current-context
kubectl get namespace shop
kubectl get storageclass
```

人工核对目标、目录内容与权限后，仅创建尚缺的资源。凭据目录只放本实例需要的文件。Chart 不会将本地数据库复制到新卷。迁移时需在开放写入前单独完成恢复。

```sh
INSTANCE="$HOME/vibeone-shop/company"
kubectl -n shop create configmap vibeone-settings --from-file=project.json="$INSTANCE/project.json"
kubectl -n shop create secret generic vibeone-credentials --from-file="$INSTANCE/secrets/"
kubectl -n shop create -f deploy/kubernetes/data.yaml
helm install shop "$CHART" --namespace shop -f "$VALUES" --wait --timeout 8m
kubectl -n shop get deploy/vo-shop service/vo-shop pvc/vibeone-data
kubectl -n shop rollout status deployment/vo-shop --timeout=2m
```

检查外部解析后的 HTTPS 证书、`/healthz`、`/readyz`、登录，以及有权用户对测试需求的读写。Gateway API 还要查看 `kubectl -n shop describe httproute vo-shop`。仅凭 Helm 操作成功，无法确认外部流量、数据持久性和企业凭据都可用。

### 升级或卸载

安排停机窗口。暂停业务写入，核对进行中的发布，制作并核验备份。妥存旧版本、数据卷声明、配置、密钥与数据库版本以备恢复。保证数据库只有一个写入进程。配置换版或凭据轮换后，在向导中按需更新资源名并变更配置修订标识。重新渲染完整方案，逐项比对。

```sh
helm upgrade shop "$CHART" -n shop --reset-values -f "$VALUES" --wait --timeout 8m
```

Pod 替换后重新读取测试记录，核实生效的镜像摘要。若数据库已升级，恢复旧版本前应将匹配快照还原到新的隔离卷。`helm rollback` 无法逆转数据库迁移。经批准卸载时运行 `helm uninstall shop -n shop --wait`，仅删除交付对象。确认保留的凭据、数据和残留入口，按企业流程处理。删除整个命名空间可能会销毁这些资源。

日常维护从 **Kubernetes / Helm → 备份与恢复** 进入。按[四项签名快照操作](claim-recovery.zh-CN.md)独立备份、演练和受控切换新卷。

## 验证记录

Helm 3.22.2 和 4.3.3 本地打包渲染通过。Docker Compose 2.26.1 实测读取向导导出的参数。隔离 Debian 13 ARM64 主机使用 K3s v1.36.1+k3s1、Helm 4、[Traefik 3.6.13](https://docs.k3s.io/networking/networking-services) 和 Gateway API v1.4.0。启用受限 Pod 策略的命名空间通过内部 Service 和两类 TLS 入口读到 `SHOP-1`。卸载、重装及切换镜像摘要后仍可读取。PVC、配置、应用 Secret、Gateway 和 TLS Secret 均保留原 UID。本次实验使用 local-path ReadWriteOnce。实际 CSI 驱动、挂载排他性、外部入口、备份和恢复仍需单独验收。
