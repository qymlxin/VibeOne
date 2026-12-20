# 发布应用与调整流量

[English](runtimes.md) · [接收器向导](connections.zh-CN.md) · [设计](../design/delivery/runtimes.zh-CN.md) · [接收器示例](../../deploy/examples/runtime/) · [Kubernetes](kubernetes.zh-CN.md) · [多路径分流](gateway-routes.zh-CN.md) · [容器对账](container-reconciliation.zh-CN.md)

## 准备独立目标

每个受管环境选择一个独立的 Linux 控制端。现有 GitOps 或发布流水线可继续使用[签名 Webhook](integration.zh-CN.md)。使用专用、可信的系统账户和主机运行接收器。Docker 守护进程控制权限按根权限管理。隔离工作台、AI 执行器与业务应用的凭据。禁止在 AI 检出目录运行接收器。避免应用接触签名密钥、执行日志、已入库文件和服务管理器。共用系统用户的 PM2 或用户服务只适合相互信任的工作负载。对强隔离场景使用容器或独立受信控制端。

```sh
npm ci --workspace=@vibeone/deployer --omit=dev --ignore-scripts
umask 077
R="$PWD/.vibeone/orders-canary"
mkdir -p "$R/secrets"
cp -n deploy/examples/runtime/docker.json "$R/config.json"
npm run -s runtime -- target "$R"
```

选择对应的 JSON 示例，按现场设置路径、服务名、端口、项目、环境、CI 包名和工作台 HTTPS 源地址。服务状态检查通过固定的本地 HTTP 端口进行。使用可信 PATH。导出 `target` 前先确定主机目录及输入文件。该命令只输出可登记的策略绑定，不读取密钥。策略修改后先完成旧操作，备份原日志，再用新的专属日志重新绑定并审批。同一服务只能有一个写入控制端。

在 `$R` 内挂载不同的 `secrets/DEPLOY_SIGN`、`secrets/DEPLOY_RECEIPT` 和 `secrets/RUNTIME_READ` 文件。各用至少 32 位可打印非空格 ASCII 高熵独立值。分别对应环境签名密钥、回执密钥和资源只读凭据。工作台采用 Webhook 环境及 `runtime` 资源，原样登记 `target` 的输出。[示例](../../deploy/examples/project.json)还要求独立 HTTP 业务探针。生产环境须配置[业务响应验收](business-checks.zh-CN.md)。密钥保存在文件内。对 `/deploy` 和 `/status` 使用受信 HTTPS 代理，保留请求原文、查询参数和鉴权，禁用缓存并限制访问源。不要公开 `/readyz` 或守护进程套接字。

## 容器目标

使用受信镜像供应链预置仓库中两个版本的摘要。沿用 [Kubernetes](kubernetes.zh-CN.md) 的 CI 制品约定，例如 `pkg:oci/orders@sha256%3A` 后接 64 个十六进制字符。将 `OLD`、`NEW` 设置成完整的 `sha256:…` 摘要。审批证据禁止使用可变标签。

- **Docker 或无特权 Podman**。运行 `npm run -s runtime -- render "$R" "$OLD"` 获取专用容器的 JSON 参数列表。审阅后在本机按参数创建，再启动具名容器。接收器核对标记、端口、摘要和无挂载条件。预留短暂停机窗口。先创建候选容器，停用原实例并更名为 `<name>-vo-previous`，再启动新实例。下次切换仅可移除之前已停止的受管备用容器。预留后缀 `-vo-next` 与 `-vo-previous`。禁止用于持久化数据。

- **Docker Compose**。将审核过的独立基础文件 SHA-256 写入 `checksum`，摘要包含结尾换行。目标服务使用单个既有副本。其他文件、路径、网络和环境由运维人员控制。按下面命令生成首个受管覆盖文件，选择新路径。后续始终使用两个文件、相同项目名称和 `--env-file /dev/null`。发布仅设置选定镜像，禁用构建、拉取和依赖变更。

```sh
npm run -s runtime -- render "$R" "$OLD" > /srv/shop/orders.version.yaml
docker compose --env-file /dev/null --project-name shop \
  -f /srv/shop/compose.yaml -f /srv/shop/orders.version.yaml \
  up -d --no-deps --no-build --pull never --wait orders
```

- **Docker Swarm**。预先创建副本服务并添加服务标记 `io.vibeone.managed=orders`，将 `orders` 换成实际名称，绑定 25 位服务 ID。在管理节点配置滚动策略，确保所有可调度节点可获取批准的摘要。接收器检查本地镜像，更新后等待所有期望副本均运行该摘要且本地探针通过。

## 进程与网关制品包

在 CI 构建干净、独立的产物目录。使用 [OCI 镜像布局](https://github.com/opencontainers/image-spec/blob/main/image-layout.md) 存储 VibeOne 发布制品，每个文件一个描述符。上限为 8192 个文件、共 1 GiB。打包编译后的分发目录，排除软硬链接、特殊文件、密钥文件及凭据。通过可信制品通道传递目录。CI 要报告 `pack` 输出的**清单摘要**。在目标主机执行 `stage`，传入独立核对的摘要。旧版与候选版本都需提前入库。

```sh
npm run -s runtime -- pack ./release-output ./orders.oci
npm run -s runtime -- stage ./orders.oci /srv/shop "$NEW"
npm run -s runtime -- check "$R"
```

- **PM2 和 systemd**。在 `profile.home` 下将初始相对符号链接 `current` 指向 `releases/<旧版摘要的64位十六进制字符>`。可信的固定启动程序在启动时加载 `current`。从启动时解析的目录获取摘要，在健康端点返回 `X-VibeOne-Release: sha256:…`。不要在每次请求时重新读取链接。先用精确名称注册 PM2 应用，或配置用户服务 `<name>.service`。接收器原子切换链接并调用 `pm2 reload <name>` 或 `systemctl --user restart <name>.service`。

- **NGINX 和 Traefik**。在每个版本中按 `routes/<name>.json` 放置[分流文件](../../deploy/examples/runtime/routes/orders.json)。选择 1 至 8 个不同的本地已授权上游，正整数百分比总和须为 100。`host`、`prefix` 和上游地址由本机绑定。启动前用 `render` 输出首个配置文件。[NGINX 示例](../../deploy/examples/runtime/nginx.conf) 包含一个生成文件，固定实际主配置摘要。[Traefik 示例](../../deploy/examples/runtime/traefik.yaml) 监听整个目录，原子替换时保证父目录可见。使用独立可写目录，并在 TLS 入口后方接入受信 HTTP 服务。放行前缀下的健康路径，例如 `/orders/healthz`。接收器核对文件、各启用上游、携带指定 Host 的真实路由及响应标记。小样本的实际请求比例可能偏离权重。

### Supervisor

沿用 PM2 的 `current` 链接和健康响应头规则。使用可信非特权用户。版本目录归该用户所有，禁止组和其他用户写入，绝对路径最多 80 字符。在该目录创建权限 0700 的 `supervisor.sock`。调整[服务端样例](../../deploy/examples/runtime/supervisord.conf)，启动可信的固定入口。[控制端配置](../../deploy/examples/runtime/supervisorctl.conf)只允许示例中的两行，使用实际套接字路径。把控制端文件路径及 SHA-256 填入向导或[目标配置](../../deploy/examples/runtime/supervisor.json)。只注册单一程序，避免进程组、自动命名及多进程。执行 `supervisorctl -c /srv/shop/supervisorctl.conf status orders` 核对。发布只重启 `orders`，请预留中断窗口。

### Caddy 和 HAProxy

沿用 NGINX 的版本分流文件。生成的站点独立于公共 TLS 和管理配置，放在同机可信入口后方。入口负责超时、访问控制、TLS 和转发头规则。先准备两个已校验版本。首次配置时把目标换成 `profile.file` 中的绝对路径，启动前检查结果。不要重定向覆盖已生效文件。

```sh
npm run -s runtime -- render "$R" "$OLD" > ./initial-route
```

- [Caddy](../../deploy/examples/runtime/caddy.json) 使用独立 `.caddyfile` 或 `Caddyfile`。用 `caddy run --config /srv/edge/orders.caddyfile --adapter caddyfile` 启动。版本目录权限与 Supervisor 一致，`caddy-admin.sock` 由这个网关独占。接收器预览前检查加权轮询模块，之后通过原生检查和私有套接字重载。已测 Caddy 2.11.9，实验机自带 2.6.2 缺少该模块。 先在 `caddy list-modules` 查找 `http.reverse_proxy.selection_policies.weighted_round_robin`，执行 `caddy validate --config ./initial-route --adapter caddyfile`。

- [HAProxy](../../deploy/examples/runtime/haproxy.json) 使用独立 `.cfg`。将[用户服务样例](../../deploy/examples/runtime/orders-haproxy.service)按实际路径和名称安装到 `~/.config/systemd/user/orders.service`。执行 `systemctl --user daemon-reload` 和 `systemctl --user enable --now orders.service`。确认 `systemctl --user show --value --property=CanReload orders.service` 返回 `yes`。接收器先验证文件再请求重载。已测 HAProxy 3.0.11。 通过 `haproxy -c -f ./initial-route` 校验草稿。

已有非根前缀的 NGINX 路由从早期生成版本升级时，请核对未决尝试并暂停接收器。使用当前摘要渲染到独立文件。核对未匹配路径的显式 404 规则，按变更流程安装，执行 NGINX 配置检查和重载，再用 `inspect` 核对域名、路径和真实标记，通过后恢复审批。保留原文件直至验收。

### 同一网关管理多条路径

NGINX、Traefik、Caddy 和 HAProxy 均可[设置并调整多路径分流](gateway-routes.zh-CN.md)。一个监听器可登记 2 至 8 个前缀，分别指定静态上游授权。浏览器可从本地编辑模板导出候选权重，CI 使用 `pack-route` 单独打包该分流文件。原有单前缀配置与文件仍兼容。上游从根路径提供服务时，可[按路径选择网关转发方式](gateway-prefix.zh-CN.md)。

## 运行及核对

```sh
npm run -s runtime -- inspect "$R" "$NEW"
npm run runtime -- serve "$R"
```

接收器仅监听回环地址。在工作台创建发布计划，选择环境并核验变更。最近一次通过的结果绑定申请人及需求修订，有效期十分钟。核对前后版本、权重和策略指纹。经独立审批后下发一次。202 仅表示已持久化接收。检查后续回执，重新执行运行版本和业务探针，处理关联事件后再收口。回滚有独立审批。回滚窗口内保留旧版。

```sh
npm run runtime -- status "$R"
npm run runtime -- recover "$R" "$ATTEMPT"
```

恢复前停止接收器，使用发布记录中的尝试编号。`recover` 核对实际身份或重发已记录的回执，不会重复操作业务服务。已确认的激活失败可核对回执并申请回滚。切换中断时先对照日志、引擎、端口、文件、标记及在运行的进程。只有原版本和身份均完整且确认没有在途操作时，才能加 `--verified-unchanged` 记录失败。未能判断的状态交由运维人员处理。禁止删除日志解锁。

正式名称空缺或容器切换中断时，按 [Docker 与 Podman 对账流程](container-reconciliation.zh-CN.md) 处理。仅主机管理员能批准启动前的固定恢复操作。交付页只提供只读指引。

### 确认 Compose 提交前恢复原状

仅当本地 `status` 的 `compose.phase` 为 `replacing` 时使用。停止接收器和其他写入程序。保留日志及 WAL、原始和当前文件、独立的引擎事件记录。核对已批项目、服务、原摘要、精确容器 ID 和启动时间，确认没有待执行的指令。把独立核准的原摘要填入 `PREVIOUS_DIGEST`。下方前两条命令只读。

先逐字节比对渲染结果与受保护原件。通过主机批准的文件操作流程只恢复覆盖文件。保持基准文件和运行中的服务不动。核实本地原镜像，确认 `inspect` 返回健康的原版本，再执行本地人工确认。请逐步执行，勿整段粘贴。

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
npm run -s runtime -- render "$R" "$PREVIOUS_DIGEST"
npm run -s runtime -- inspect "$R"
npm run -s runtime -- recover "$R" "$ATTEMPT" --verified-unchanged
npm run -s runtime -- status "$R" "$ATTEMPT"
```

预期结果是本次尝试**失败**，服务保持原样。若仅回执待发送，可用普通 `recover` 重试。接收器在镜像检查前后两次核对同一服务，恢复过程不发起 Compose 变更或修改文件。ID、启动时间、基准文件身份、镜像或标签不符，覆盖文件异常或就绪失败时仍保留未结状态。`submitting` 状态下，恢复覆盖文件不足以证明未提交。`preparing` 或旧日志仍须完整匹配原组合身份。

### Compose 更新中断且证据不完整

接收器可能已将候选摘要写入[覆盖文件](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/)，却在执行 `docker compose up` 前停止。此时原容器可能仍能通过健康检查。控制器状态与操作日志一致前，结果保持不确定。停止接收器并暂停其他部署任务，受控保存操作日志及 WAL、基准配置和覆盖文件。移动或修改文件前记录其身份信息。使用原接收器安装目录执行以下本机检查。

```sh
npm run -s runtime -- status "$R" "$ATTEMPT"
npm run -s runtime -- inspect "$R"
```

将尝试编号、Compose 项目和服务、运行中的容器 ID、镜像摘要及健康状态，与获批计划和守护进程操作记录逐项比对。若覆盖文件与运行镜像不一致，`inspect` 可能失败。旧日志将原容器 ID 与覆盖文件身份一起绑定。即使按原内容逐字节重建文件，其身份也已改变，健康检查通过后 `recover --verified-unchanged` 仍可能无法确认恢复原状。

若日志缺少独立核验原容器及更新是否已提交的证据，保留未结尝试并进入事件排查。禁止为了清空队列重复执行 `up`、套用独立容器恢复流程、修改操作日志或上报回滚成功。若已确认获批候选实际生效，独立核验后使用常规恢复流程。共享工单中不得附带守护进程原始输出、凭据或私有路径。

## 复现 Linux 验收

仅使用一次性 Linux 虚拟机。准备带 Compose 的 Docker、单节点 Swarm、无特权 Podman、PM2、systemd 用户会话，并将 Supervisor、NGINX、Traefik、Caddy 和 HAProxy 加入 PATH。HAProxy 测试服务使用 `/usr/sbin/haproxy` 与 `/usr/bin/kill`。在隔离网络的 `127.0.0.1:5050` 启动临时镜像仓库。安装带 `httpd` 的静态 BusyBox。使用干净目录中的 [lab.Dockerfile](../../deploy/examples/runtime/lab.Dockerfile)、名为 `busybox` 的静态程序和 `index.html` 构建镜像，第一版内容为 `old`，第二版为 `new`。推送到回环仓库，并在两种引擎中提前拉取两个摘要。不要外发测试镜像。

```sh
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW"
```

可追加一种或多种引擎编号进行定向检查。每款选中的网关都运行四组场景，覆盖既有单路径和三路径、移除前缀的单路径及混合转发。脚本会创建真实资源和临时监听器，验证伪造及重复请求、线上摘要与 HTTP 响应、各网关 20 次请求的 25/75 分流、错误域名及路径拒绝、回滚及每个目标两份鉴权回执。回调服务为本地测试端。验证范围为单台 Linux 主机，多节点调度、TLS 入口、生产负载和供应商权限需单独验收。
