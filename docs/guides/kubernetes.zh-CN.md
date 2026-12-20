# 发布指定版本的 Kubernetes 应用镜像

[English](kubernetes.md) · [流水线协议](integration.zh-CN.md) · [设计](../design/delivery/kubernetes.zh-CN.md) · [部署 VibeOne 本身](operations.zh-CN.md) · [隔离 K3s 演练](k3s-deployment-lab.zh-CN.md) · [只读对象](kubernetes-objects.zh-CN.md)

可选接收端通过 Kubernetes API 更新一个已有的 Deployment。适用于没有其他控制器管理镜像的应用。已由 GitOps 管理的服务继续使用已有流水线。通用 Webhook 可移除示例资源的 `image`，也可以在自有流水线实现[镜像绑定核对](../../packages/plugin-sdk/README.zh-CN.md)。

## 1. 分开配置两个身份

- 工作台使用独立的[只读角色](../../deploy/examples/monitoring/role.yaml)。按[项目样例](../../deploy/examples/project.json)配置 `quality`、Kubernetes 必查资源和只读凭据、签名环境。资源的 `image` 对象指定 Deployment UID、容器名和含域名的无标签仓库。按实际情况填写命名空间、工作负载名与 UID。每个环境只绑定一个镜像。核对 `quality.package` 和 CI 上报的 OCI 包名。

- 接收端运行在独立可信主机，每个目标使用单独私有目录。[接收端角色](../../deploy/examples/deployer/role.yaml)仅允许对一个 Deployment 执行 `get` 和 `patch`。替换名称与命名空间后再绑定到专用服务账号。注意 [Kubernetes RBAC 的限制](https://kubernetes.io/docs/concepts/security/rbac-good-practices/)，写凭据失陷时可能被用来修改 Pod 模板。企业授权前需设置准入策略、镜像来源限制、受限服务账号和出站网络策略。工作台与编码执行器不应持有集群写凭据。

## 2. 私有配置与检查

在接收端主机上使用单独的源码副本，以无特权账号执行以下操作。使用新目录。`data/` 放在持久本地文件系统上，单进程写入。按敏感运维数据备份日志。

```sh
npm ci --workspace=@vibeone/deployer --omit=dev --ignore-scripts
umask 077
R="$PWD/.vibeone/orders-live"
mkdir -p "$R/secrets"
cp -n deploy/examples/deployer/config.json "$R/config.json"
```

编辑[接收端配置](../../deploy/examples/deployer/config.json)。填写集群 API 与工作台的 HTTPS 来源，不加末尾斜杠。使用私有 CA 时可在 Node 启动前设置 `NODE_EXTRA_CA_CERTS`，需保持证书校验。六个镜像字段须与项目配置和真实对象一致。日志绑定目标身份及两端来源。更换目标时先核实所有历史尝试，再使用新日志目录。

通过密钥管理服务挂载三个不同的文件，每次操作重新读取。密钥至少为 32 位无空白的可打印 ASCII 字符。集群令牌宜短期有效并自动轮换。

| `secrets/` 下的文件 | 内容 |
|---|---|
| `DEPLOY_SIGN` | 该 Webhook 环境的签名密钥原值。 |
| `DEPLOY_RECEIPT` | 该环境独立的回执密钥。 |
| `KUBE_TOKEN` | 受限接收端服务账号的 Bearer 令牌。 |

```sh
npm run deployer -- check "$R"
npm run deployer -- inspect "$R"
```

`check` 离线检查文件。`inspect` 进行一次已鉴权的 GET，在工作负载就绪且符合配置时输出当前的制品编号、代次和可用副本数。该命令无法验证写权限。当前镜像需已采用 `registry.example/shop/orders@sha256:…` 形式，替换成实际仓库与摘要。首次联调使用独立的临时测试目标。

## 3. 启动与核对

```sh
npm run deployer -- serve "$R"
```

`serve` 启动有写权限的服务。用可信 HTTPS 反向代理将批准的环境 URL 转到 `http://127.0.0.1:4320/deploy`，保留请求字节与签名头。`GET /readyz` 仅检查接收进程。保持回环端口私有。HTTP 202 表示签名请求已记账。接收新的有效请求后会实际改变镜像。

在生产环境清单中加入独立于集群 API 源站且配置了[预期业务响应](business-checks.zh-CN.md)的 HTTP 资源。先在工作台检查当前资源。发布计划中展开镜像引用，核对已批准的构建和 UID。选择最近检查的版本，或输入当前镜像的 SHA-256 摘要、完整固定引用或同包制品编号作为回退。接收端会拒绝过期回退版本。评审人批准后由运维下发。接收端使用[带前置条件的补丁](https://kubernetes.io/docs/reference/using-api/api-concepts/)更新选中镜像，设置 `delivery.vibeone.io/attempt` 注解，核对代次和副本后回传结果。确认交付前，工作台仍需独立执行所有检查并确认事件恢复。回滚须单独审批和下发。对象变化时先核对再处理。

## 4. 核实不确定结果

```sh
npm run deployer -- status "$R"
npm run deployer -- status "$R" "$ATTEMPT"
npm run deployer -- recover "$R" "$ATTEMPT"
```

将 `ATTEMPT` 设为发布时间线中的尝试编号。先检查集群审计与 Deployment，恢复前停止正在运行的接收端。`status` 默认查看唯一在途记录。`recover` 可能发送回执并改变业务流程，不会向集群发送变更。

| 状态 | 恢复动作 |
|---|---|
| `accepted` | 未开始写入，按中断上报失败。 |
| `applying`、`uncertain` | 重新读取目标，核对尝试注解、UID、下一代次、预期镜像和完整就绪。控制器明确报告进度超时则上报失败，其他不明情况继续保留。 |
| `receipt` | 重发已保存的相同回执。 |
| `settled` | 无需再次处理。 |

仅在独立确认请求从未生效后，运维才能为 `recover` 添加 `--verified-unchanged`。要求原镜像与代次未变、当前尝试未写入注解且旧 resourceVersion 已失效。该操作记录失败。若实际对象已偏离任何可验证状态，暂停变更，进入事件处置流程。禁止通过删除日志或伪造成功解锁队列。
