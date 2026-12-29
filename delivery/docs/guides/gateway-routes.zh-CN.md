# 管理多路径网关分流

[English](gateway-routes.md) · [接入配置](connections.zh-CN.md) · [主机要求与恢复](runtimes.zh-CN.md) · [证书和 DNS](domain-health.zh-CN.md) · [设计](../design/delivery/gateway-routes.zh-CN.md)

在可信 TLS 入口后，为每个受管的 NGINX、Traefik、Caddy 或 HAProxy 监听器配备独立接收器。运维负责专用域名、回环监听、本机上游授权、配置文件和版本库。隔离网关控制端、凭据目录和持续集成（CI）环境。分流编辑器不会发起网络访问或部署。

## 1. 设置主机策略

在「接入配置 → 发布与网关 → 接入向导」选择网关，完成接收器常规配置。填写第一条路径前缀、上游别名、私有地址与初始百分比。点击「添加路径」，在每条新增路径中勾选可用上游。可在路径选择框切回其他路径。新增路径默认不授权任何上游。多路径模式下，未勾选的上游不能接收该路径流量。已勾选但权重为 0 的上游可以在后续版本启用。核对页需检查所有备用授权和根路径规则。

`profile.paths` 可登记 2 至 8 条路径，一个监听器共用不超过 32 个不同上游。每条路径启用 1 至 8 个已授权的别名，正整数百分比合计 100。前缀必须以 `/` 开头和结尾，长度不超过 90 个字符。每段可用英文字母、数字、下划线和连字符。多路径模式下 `profile.prefix` 只限制路径范围，由向导计算最长公共目录。仅在明确登记 `/` 时才接收其他请求。单前缀配置保留原有格式和渲染方式。

例如，[Traefik 私有配置](../../deploy/examples/runtime/multi/config.json)允许订单和结算同时调整，管理路径固定只允许一个上游。[初始文件](../../deploy/examples/runtime/multi/orders.json)和[本次变更](../../deploy/examples/runtime/multi/candidate/orders.json)的百分比如下。

| 路径 | 可用别名 | 初始版本 | 候选版本 |
|---|---|---|---|
| `/orders/` | `blue`、`green` | blue 100% | blue 25%、green 75% |
| `/orders/admin/` | `internal` | internal 100% | internal 100% |
| `/billing/` | `blue`、`green` | green 100% | blue 100% |

对规范 URL，多路径规则区分大小写并按完整路径段匹配。`/orders/admin` 和 `/orders/admin/42` 由 `internal` 处理，`/orders/administer/` 参加订单分流，`/orders-old` 返回 404。默认转发完整路径。若上游从 `/` 提供服务，可[按路由选择移除前缀](gateway-prefix.zh-CN.md)。由入口统一处理 URL 规范化、鉴权、歧义编码及重复分隔符，不能以路径代替授权。每个生效上游都要支持该路径下的健康端点，例如 `/orders/admin/healthz`。避免父路径健康地址被更长的规则匹配。

## 2. 分开保管主机配置与 CI 文件

**config.json** 仅由接收器主机保管，避免业务应用和 CI 读取。分流文件只记录生效百分比。[编辑模板](../../deploy/examples/runtime/multi/orders.traffic.json)包含公开目标、策略指纹、授权别名和参照分流。后两者也需按内部部署资料保管。向导模板尚无已核验的参照摘要。按[接入方案流程](connections.zh-CN.md)在受控主机启用。修改地址、授权别名、路径、健康检查位置或驱动策略时，需要重新绑定、渲染初始配置并审批，先核对旧发布尝试。只在授权范围内调整权重可沿用接收器。

在已安装依赖的交付模块根目录（`delivery/`）执行以下本地试验。只创建私有 OCI 制品目录，不启动网关。`pack-route` 读取受限大小的普通文件，逐条对照模板校验路径，按模板中的工作负载名仅打包规范化后的 `routes/orders.json`。CI 应独立核对模板和预期目标。

```sh
umask 077
EX=deploy/examples/runtime/multi
OUT=$(mktemp -d)
npm run -s runtime -- target "$EX"
npm run -s runtime -- pack-route "$EX/orders.traffic.json" "$EX/orders.json" "$OUT/initial.oci"
npm run -s runtime -- pack-route "$EX/orders.traffic.json" "$EX/candidate/orders.json" "$OUT/next.oci"
```

以下是样例清单的初始和候选摘要。文件内容变化会影响摘要，请独立留存实际 CI 输出。

```text
sha256:8024dcdc8d17bdd8f5067ff51f060b7d5a54658837720c1b6cbcb3d4882733e0
sha256:1dde08a9f016352476f0ecf279b9b33408438463bcb4d36b281f31a479af9d78
```

## 3. 编辑已有版本

在接收器用 `inspect` 确认当前摘要，`R` 指向接收器专用目录，`OLD` 取独立核验后的当前生效摘要。以下只读导出会对照该摘要核实已入库版本的内容。仅凭导出不能证明监听器正在运行该版本。请选择新的输出文件名。

```sh
npm run -s runtime -- inspect "$R"
npm run -s runtime -- traffic "$R" "$OLD" > orders.traffic.json
```

在相同项目选择「发布与网关 → 调整分流」，导入已导出的模板。与已登记目标不符，或与近期运行检查有差异时，会阻止导出。最近样本已超过十分钟、没有读数或目标尚未登记时，页面会明确提示尚未验证的内容，发布前仍须重新核验主机。逐路径调整授权范围内的百分比，选择「比较变更」，核对变化及保持不变的路径后下载候选文件。编辑和对比都在浏览器本地完成。通过受控渠道交接模板和已评审的文件。

在 CI 执行 `npm run -s runtime -- pack-route orders.traffic.json orders.json ./candidate.oci`。有已核验参照摘要时会拒绝未变更的候选文件。将新清单摘要 `NEW` 通过已授权的构建事件登记。按[主机流程](runtimes.zh-CN.md)在接收器入库，保留已核验的上一版以便回滚。

## 4. 审批、观察与回滚

执行 `npm run -s runtime -- inspect "$R" "$NEW"`，核对策略指纹、当前和候选摘要、路径集合、授权及每项权重。在 VibeOne 中创建发布、重新核验运行版本，经独立审批后下发一次。接收器检查生效上游，并通过每条路径分别读取 `X-VibeOne-Release` 和 `X-VibeOne-Route`。收到回执后重新执行运行版本和独立业务检查。即便摘要正确，任一路径的权重不符仍会阻止确认交付。回滚需另行审批，按整个版本撤回。先核对反向分流对比与回执，再启动新工作。

隔离 Linux 演练在 NGINX 1.26.3、Traefik 3.8.3、Caddy 2.11.9 和 HAProxy 3.0.11 上完成单路径及多路径共 8 组验证。多路径每组使用三条路径，覆盖无尾斜线、嵌套匹配、错误域名、相似路径、覆盖上游标记、激活后主路径 20 次请求 5 蓝 15 绿、回滚后 20 次全蓝、重复投递和两份鉴权回执。结果来自本机 HTTP 监听器。实际入口、授权人员、业务上游和生产负载需独立验收。

## 5. 排查预检超时

网关候选预检在同一轮核对线上监听器及两组已选上游。即使监听器与上游地址相同，每条生效前缀也要返回自己的版本和路由标记。仅本轮完全相同的直连检查共用一次 GET。每次预检、下发前、实际变更文件前和上线观察均重新请求。[核验设计](../design/delivery/gateway-probe-budget.zh-CN.md) 说明请求上限。

- 网关候选请求需要接收器在 25 秒内完成，工作台最多等待 27 秒。受信代理需为此保留时间和网络开销。普通网关读取在接收器限时 14 秒，工作台沿用 15 秒。上述时限适用于状态核验，已批准的部署另有发布窗口。

- 含并发观察在内，每个驱动同时执行最多 16 个 HTTP 请求。各上游健康路径需在 2.5 秒内返回完整的 2xx 响应头。检查 DNS、监听器 Host 和路由标记、已选上游健康状态、本机服务管理器、暂存包完整性与生成文件。策略变化须重新评审。禁止为通过核验而移除路径或跳过检查。

- 超时或缺少标记会阻止候选通过。504 响应不包含上游详情。修复原因后再次选择「核验变更」。核对路径数和每项候选权重，在十分钟内提交。核验结果绑定当前成员、需求修订、环境及制品。

在已安装依赖的仓库中运行[独立 HTTP 演练](../../scripts/gateway-probe-lab.ts)。脚本仅创建临时回环监听器和路由暂存数据，串联工作台读取、独立只读凭据的接收器和模拟上游，无需安装网关服务。

```sh
node --experimental-strip-types scripts/gateway-probe-lab.ts
```

六项本地检查通过。八条路径、八个重叠上游、各等待 1.2 秒时，72 次 GET 用时 6,062 毫秒。新旧上游不重叠、各等待 2.3 秒时，136 次 GET 用时 20,776 毫秒。峰值均为 16。标记错误与上游卡住均未放行，客户端断开后取消待处理请求，再次读取线上版本成功。时长随主机负载变化。另在隔离 Linux 主机使用 `8306abf` 复验 NGINX、Traefik、Caddy 和 HAProxy 真实单路径及多路径发布与回滚，八组全部通过。
