# 配置项目接入

[English](connections.md) · [安装](install.zh-CN.md) · [接入协议](integration.zh-CN.md) · [主机接收器](runtimes.zh-CN.md) · [Kubernetes](kubernetes.zh-CN.md) · [只读对象](kubernetes-objects.zh-CN.md)

若工作台直接部署在 Linux 上并使用 systemd 或 PM2，每次离线应用或回退配置后，在重新启动前[复核服务账号权限](host-install.zh-CN.md#每次配置变更后复核权限)。

## 1. 选择项目

以项目管理员身份登录，在「集成与插件 → 配置接入」中默认编辑当前项目。可按名称搜索并新增，或在「已接入」按固定编号替换或移除。替换需要完整填写新配置，未填的可选项恢复为页面默认值。未列入变更的接入保留原状。评审规则只能替换。人员和企业身份另行维护。

为其他实例准备时，可在[演示页](http://127.0.0.1:4317/#/VO/connections)选择「为新项目配置」并填写项目编号。新实例向导使用相同编号，关闭重复的可选接入。先在独立私有目录使用团队模板初始化。新装方案仅能新增，即使编号已存在也按空项目试算。页面不探测外部目标。演示环境请填写虚构信息。

接入 GitHub Issues、[GitLab 工单](gitlab-replies.zh-CN.md)或飞书时，分别核对[接收业务回复](source-replies.zh-CN.md)和对外回告权限。两项默认都关闭。

启用或升级 [Jira Cloud 收件](jira-visibility.zh-CN.md)前，请在本机自检建单样本。确认 `issue.fields.security` 显式为 `null`，并核实全体项目成员都可以阅读该工单。

[企业微信文本收件](wecom-intake.zh-CN.md)使用专用机器人，逐项配对群聊与授权成员，另行授权私聊。首次测试时保持两个缺项开关关闭。

## 2. 组合方案

使用「发布与网关 → 接入向导」配置受管目标。填写工作台和接收器各自的源站、CI 使用的包名、独立业务健康地址以及工作负载。自建流水线也可选择签名环境并指定检查项。资源通过编号关联，探针须归属相同环境。已配置 CI 时请使用其包名，并确认必需检查。生产环境应在晋级路径最后。对生产环境清单中的 HTTP 检查选择「JSON 字段匹配」或「纯文本匹配」。详见[业务响应验收与旧实例升级](business-checks.zh-CN.md)。

关闭向导前将 **config.json** 下载到接收器专用主机。对于网关，还要把版本权重保存为发布源中的 `routes/<name>.json`。初始配置仅由目标主机保管。Compose、NGINX 与 Supervisor 可选择本机文件计算摘要，也可填入精确 SHA-256 值。浏览器计算摘要需使用 HTTPS 或本机回环地址。点击「加入接入方案」一次登记环境、目标、HTTP 探针及可选 CI。编号冲突时更换编号或逐项替换已有配置。

同一网关需要管理多条路径时，使用「添加路径」分别指定授权的上游别名。编辑模板与接收器私有配置分开保管。接入后可使用「调整分流」，按已核验的版本在本地生成候选文件。核对、CI 打包与回滚见[多路径分流](gateway-routes.zh-CN.md)。

若要巡检 Linux 主机，选择「基础设施 → Node Exporter」。按[主机容量指南](node-capacity.zh-CN.md)指定可写挂载点，设置可用内存、磁盘和 inode 下限，再与定时巡检和环境关联。

若要核验服务指标，选择「基础设施 → Prometheus」。按[连续验收指南](prometheus-window.zh-CN.md)核对精确标签、采样间隔、私有配置启用和部署后的观察时长。

为外网或内网网关添加「基础设施 → TLS 证书」和「DNS 记录」。[域名巡检指南](domain-health.zh-CN.md)提供可导入方案、离线启用和续期复查步骤。预期 DNS 地址会写入私有方案并提交工作台核对。

进入「核对方案」，逐一确认原编号、新目标、动作和凭据用途。核对时向当前工作台提交接入字段，接收器私有路径、文件内容和上游地址除外。任何字段、地址或表达式均不要填写秘密值。方案、下载内容和终端输出均按内部资料保管。确认后下载 `SHOP.connections.json`。切换项目或刷新会清空内存草稿。仅导入可信管理员提供的方案。已有项目的配置版次变化后，旧方案失效。

## 3. 部署主机核对与启用

在产品根目录以实例所属账号操作。下例假设项目 `SHOP` 位于 `.vibeone/SHOP`。按实际目录设置 `D`。项目编号和目录名相互独立。多项目共用一个实例目录，逐个应用方案。

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- inventory --dir "$D" --project SHOP
npm run -s connections -- plan --dir "$D" --from "$F"
```

核对 `previousDestinations`、`destinations`、`policies` 和 `issues`。为缺失的每项 `operator` 引用，通过秘密管理系统将独立的单行凭据置于 `$D/secrets/<name>`，文件名精确匹配。使用私有普通文件，限制为服务账号可读，不使用链接。`generated` 项在启用时新建，请勿预填。标记为沿用的执行器密钥保持原样。尤其是回退后，以主机核对输出的文件名为准。

结束受影响的执行、晋级和订阅投递，按日常流程备份并停止工作台，再次核对。服务和配置工具共用本机独占锁。确认 `missing` 和 `issues` 均为空，再使用本次核对输出的完整 `approval`。将方案文件和确认摘要纳入变更记录。摘要用于匹配核对的数据，实际操作权限与变更审批由部署流程管理。

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
# Replace this value after review.
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

主机接收器将签名环境的 `SIGN`、`RECEIPT` 对应到 `DEPLOY_SIGN`、`DEPLOY_RECEIPT`，将主机资源的 `READ` 对应到 `RUNTIME_READ`。Kubernetes 接收器另配受限的 `KUBE_TOKEN`。集群只读令牌仅保留在工作台。允许下发前按照对应指南准备并核验接收器。

选择一种启动方式。前台进程执行 `npm run instance:start -- "$D"`。仓库 Compose 方式将 `VIBEONE_INSTANCE` 指向实际绝对目录，执行 `docker compose up -d --force-recreate workspace`，使单文件挂载指向替换后的配置。Kubernetes 按[运维指南](operations.zh-CN.md)更新配置和密钥版本。确认 `/readyz`，重新登录并运行只读探针。接入生产前先验证非生产发布和回滚。

## 4. 回退配置

```sh
npm run -s connections -- history --dir "$D"
ID='HISTORY_ID'
npm run -s connections -- rollback --dir "$D" --revision "$ID"
APPROVAL='REVIEWED_ROLLBACK_DIGEST'
npm run -s connections -- rollback --dir "$D" --revision "$ID" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

使用启用时返回的历史编号，核对 `matchesCurrent` 和拟恢复目标，确认前停止服务。重复启动与健康检查。回退仅恢复所选项目的接入配置。业务数据、已发布应用和凭据另行管理。将 `connection-history/` 与旧版凭据一起妥善保管。原子替换前的中断可能留下未引用的文件或历史，核对清单及历史后再次试算。请保留回退依赖的凭据。
