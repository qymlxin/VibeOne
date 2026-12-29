# 分布式部署

[English](cluster-deploy.md) · [架构决策](../adr/0003-distributed-delivery.zh-CN.md) · [投递语义](../design/delivery/cluster-integrations.zh-CN.md)

## 设计

每家公司部署两组可分别扩容的进程。Go API 副本提供 React 网页、Rust WebAssembly 和 HTTP 接口。负载均衡器保留包含端口的原始 Host。任一就绪副本都能接续 PostgreSQL 中的会话。独立 Go 工作进程签名并投递项目事件。只有工作进程持有订阅密钥，只有 API 持有成员和收件密钥。两者使用同一份项目策略。原有 SQLite 实例继续使用单独的存储与访问来源。

| 进程     |        副本数量 | 单副本上限     | 单副本数据库连接池 |
| -------- | --------------: | -------------- | -----------------: |
| API      |               2 | 64 个并发请求  |                 12 |
| 工作进程 |               2 | 4 个并发投递   |                  4 |
| 结构迁移 | 上线前 1 个任务 | 不接收业务请求 |                  2 |

稳定运行时为应用预留 32 个数据库连接。两组各增加一个滚动更新副本时需要 48 个，计入迁移任务后需要 50 个。另为管理、监控及正在退出的副本保留余量。与数据库负责人核对实际连接上限及 TLS 配置。单库仍是共享故障点。本地 Compose 样例只使用一个 PostgreSQL 数据卷。企业集群应提供托管主库入口、恢复演练及独立的故障切换策略。

[Docker 构建上下文](https://docs.docker.com/build/concepts/context/)只允许镜像需要的源码和依赖声明。使用[交叉编译](https://docs.docker.com/build/building/multi-platform/)构建 Go 程序，Node 和 Rust 使用构建机自身架构。生产容器使用非 root 身份运行，不含语言工具链或 Shell。迁移任务、两个 API 和两个工作进程使用同一镜像摘要。

依靠 [Compose 依赖条件](https://docs.docker.com/compose/how-tos/startup-order/)依次确认数据库健康、结构迁移、权限授予和 API 就绪。只在本地回环地址开放 NGINX 端口。[上游域名解析](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#resolve)随容器变化刷新 API 地址。Kubernetes 需先单独执行迁移。[就绪探针](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)检查数据库和版本，存活探针只检查进程，数据库中断时会摘除流量，避免循环重启。限制[滚动更新并发](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#max-surge)，不给应用容器 Kubernetes API 访问权限。

## 验收

使用独立的空白测试库。核对集群清单、连接预算、静态入口、WebAssembly 内容类型、跨副本认证请求、签名事件投递和工作进程优雅停机。将一个 API 摘出流量后确认现有浏览器会话仍可使用。接入企业流量前，在受控环境验证真实 TLS 链路和备份恢复。

## 本地双副本演练

从交付模块根目录（`delivery/`）开始，使用本地 Docker Engine、BuildKit、Compose v2、OpenSSL 和 Python 3.10 以上版本。示例假设 `vibeone-trial` 是全新的 Compose 项目。若有同名实例，请更换项目名。使用仓库外的新密钥文件，与数据卷一起妥善保管，避免密钥进入历史记录及日志。完整输出 Compose 配置会展开密钥值。

```sh
docker build -f deploy/cluster/Dockerfile -t vibeone-cluster:local .
python3 -I deploy/cluster/verify.py
keys="$HOME/.vibeone-trial.env"
sh deploy/cluster/new-env.sh "$keys"
vibeone_cluster_trial() { docker compose -p vibeone-trial --env-file "$keys" -f deploy/cluster/compose.yaml "$@"; }
vibeone_cluster_trial config --quiet
vibeone_cluster_trial up -d --no-build
vibeone_cluster_trial ps -a
curl -fsS http://localhost:8090/readyz
```

验证脚本使用同一镜像，在空闲回环端口创建随机命名的独立 Compose 项目。脚本轮流停止和启动两个临时 API，核对数据库角色授权、会话接续、命令与收件重放、注销失效及两个示例 App 的上架、启用和停用，再清理自己的容器与数据卷。若样例已配置外部订阅，脚本拒绝执行。脚本不会连接现有项目。

打开[试用入口](http://localhost:8090/)，从私有文件中使用对应角色的密钥。[项目策略](../../deploy/cluster/project.json)中的 `VO_PM_KEY`、`VO_DEV_KEY`、`VO_REVIEW_KEY`、`VO_OPS_KEY` 和 `VO_ADMIN_KEY` 分别对应产品、开发、评审、运维及管理。仅将 `VO_INTAKE_KEY` 用于 CloudEvents 接口。未配置订阅时工作进程待命。启用已核准的投递目标时，在策略的 `subscriptions` 下配置 ID、地址、事件分组和密钥引用，只有工作进程获得对应的密钥环境变量。修改配置后重建两组进程。详见[投递规则](../design/delivery/cluster-integrations.zh-CN.md)。

示例通过[初始角色](../../deploy/cluster/bootstrap.sql)和[迁移后授权](../../deploy/cluster/grants.sql)分开数据库结构所有者、API 和工作进程的数据库权限。初始化只在空卷执行一次。仅编辑环境文件不会轮换已有的 PostgreSQL 角色密码。此处数据库网络连接采用明文，仅用于隔离的本地环境。企业部署使用托管密钥与验证证书的 TLS 连接。

由运维独立执行已审核的 [App](../design/delivery/cluster-catalog.zh-CN.md) 上架，使用迁移身份运行管理任务。容器用户 65532 必须可读样例包目录，目录中只包含两份已审核的文件。服务分发的模块可被公开访问，上架前务必完成代码审查。由项目管理员在 App 目录中显式启用。

可选的 `plugins` 构建目标独立导出已列入构建清单的示例包。最终运行镜像不内置这些包。选择空目录导出，核对清单与源码后按需上架通过审核的包。

```sh
packages=$(mktemp -d)
docker build -f deploy/cluster/Dockerfile --target plugins --output "type=local,dest=$packages" .
vibeone_cluster_trial run --rm --no-deps -v "$packages/delivery-checks:/package:ro" migrate stage /package
```

使用 `vibeone_cluster_trial down` 停止演练并保留数据库，再次启动时使用相同的项目名和密钥文件。核对连接上限后，可通过 `vibeone_cluster_trial up -d --no-build --scale api=3 --scale worker=3` 临时增加副本。单台 Docker 主机只具备进程级冗余。

本示例默认关闭[只读评审助手](../design/delivery/cluster-review-assist.zh-CN.md)。Go 工作进程负责事件投递。选择启用评审助手的企业需在独立受限主机上部署运行官方 Codex SDK 或 Claude Agent SDK 的 Node.js 评审进程。该主机单独保管模型凭据，使用项目专属令牌连接 Go API。应用镜像不含 Node.js、模型凭据、工作区或评审进程。仅导出评审 App 不会开启评审任务。

## 升级与回退

当前跨版本升级需要维护窗口。API 就绪检查和工作进程启动检查要求数据库迁移版本与当前二进制预期版本严格相等。升级前停止入口写入，排空请求并停止两组旧进程，备份数据库并确认可恢复。执行迁移、重新授权，启动同一版本的所有副本。确认 API 就绪、会话和投递行为正常后恢复流量。迁移后旧镜像可能无法启动，回退前核对版本、已投递事件和新增写入。滚动更新参数仅限定副本数量，无法保证跨版本零停机。

网页加载可能跨越多台 API 和版本切换。切流前在同源静态资源服务预置新旧两版带哈希的 `/assets/` 文件，包括 JavaScript、CSS、字体和 Rust WebAssembly，并保留到回退窗口结束。也可采用蓝绿部署，同时让旧资源继续在原路径可用。入口 HTML 应重新验证缓存。切流前后分别用新旧入口清单检查资源路径及 MIME 类型，确保先打开的页面还能加载所需资源。

## Kubernetes 上线步骤

每套实例分配独立的命名空间、PostgreSQL 数据库、结构所有者和应用角色。通过部署系统提供三份单独的 Secret。每份都包含自身登录身份的 `VIBEONE_DATABASE_URL`，启用证书校验。若 PostgreSQL 使用私有证书机构，还需挂载对应的 CA 证书。

| Secret            | 数据库地址以外的内容                                             |
| ----------------- | ---------------------------------------------------------------- |
| `vibeone-migrate` | 无                                                               |
| `vibeone-api`     | 项目策略中的五个成员密钥和收件密钥，启用 GitHub 后再加入对应密钥 |
| `vibeone-worker`  | 仅已获批的事件签名密钥，可为空                                   |

1. 将[部署目录](../../deploy/cluster/)复制到私有发布工作区。把三个 Kubernetes 工作负载中的 `registry.example.org/vibeone:review` 替换为相同的获准镜像摘要。把 `https://vibeone.example.org` 替换为实际的外部来源，不带末尾斜杠。先修改项目策略并创建对应 Secret。
2. 核对当前 Kubernetes 上下文和命名空间。在副本目录用 `kubectl create -f kubernetes/migrate.yaml -o name` 创建[迁移任务](../../deploy/cluster/kubernetes/migrate.yaml)。将输出名称代入 `kubectl wait --for=condition=complete --timeout=300s JOB_NAME` 并等待成功。由结构所有者执行 `grants.sql`，根据数据库授权策略适配角色名。任何步骤失败均暂停上线。
3. 用 `kubectl kustomize .` 渲染，审核生成的策略 ConfigMap、Service、中断预算和两个 Deployment。确认后用 `kubectl apply -k .` 应用并检查两组发布状态。工作进程不开放 HTTP 端口，需监测重启情况、`vo_outbox` 中待投递记录的等待时间和失败记录。轮换 Secret 后重启相关工作负载。
4. 通过已获准的 TLS 入口对外提供 `vibeone-api:4318`。保留 Host 与 Origin，限制总请求速率，约束网络访问并确保 PostgreSQL 只对内可见。核实数据库版本与两个副本上的重放行为。回退时只运行与当前数据库兼容的镜像，恢复数据库备份前需核对新增写入。
