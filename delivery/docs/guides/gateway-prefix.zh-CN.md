# 用公开路径前缀访问上游根目录

[English](gateway-prefix.md) · [分流编辑](gateway-routes.zh-CN.md) · [主机配置](runtimes.zh-CN.md) · [设计和实现参考](../design/delivery/gateway-prefix.zh-CN.md)

用户通过 `/orders/42` 访问、应用实际提供 `/42` 时，在 `/orders/` 路径勾选「转发时移除前缀」。应用已支持 `/orders/42` 时，保留默认配置。NGINX、Traefik、Caddy 和 HAProxy 可在同一受管监听器混用这两种方式。

## 按路径选择转发方式

打开「接入配置 → 发布与网关 → 接入向导」，选择网关，填写本机健康路径、域名与路由前缀。若分别填写 `/healthz` 和 `/orders/`，勾选移除前缀后，向导会展示网关检查地址 `/orders/healthz` 和上游检查地址 `/healthz`。点击「添加路径」即可为每条路径分别选择转发方式和授权上游。逐项核对路径、备用别名和百分比。

[Traefik 示例](../../deploy/examples/runtime/prefix/config.json)移除 `/orders/` 和 `/billing/`，保留 `/orders/admin/`。网关优先匹配最长的完整路径段，区分大小写，最多移除一次前缀并保留查询参数。

| 公开请求 | 上游请求 | `X-Forwarded-Prefix` |
|---|---|---|
| `/orders` 或 `/orders/` | `/` | `/orders` |
| `/orders?detail=1` | `/?detail=1` | `/orders` |
| `/orders/42?detail=1` | `/42?detail=1` | `/orders` |
| `/orders/orders/42` | `/orders/42` | `/orders` |
| `/orders/admin/42` | `/orders/admin/42` | 无 |
| `/billing/healthz` | `/healthz` | `/billing` |
| `/orders-old` | 404，无上游请求 | 无 |

单路径在私有配置中使用 `profile.stripPrefix`。多路径仅在需要移除前缀的 `profile.paths` 条目中添加 `"stripPrefix": true`。保留路径时省略该字段。`false`、移除根路径 `/`、自定义重写和多路径顶层设置都会被拒绝。只有单独登记根路径才会匹配其他请求。

**开放服务前**，在回环监听器前设置负责传输层安全协议（TLS）终止的受信入口，统一执行身份认证和访问控制。转发前拒绝有歧义的百分号编码、重复分隔符、点路径段和反斜线，清除客户端传入的转发请求头及别名。各引擎处理 URL 规范化的方式不同。隔离私有服务、管理端点和发布标记，避免对外泄露。路径与请求头均不能作为身份凭据。

只要有路径启用移除前缀，生成的站点就会清除所有路径上客户端传入的 `X-Forwarded-Prefix` 及下划线别名，并在移除前缀的路径设置唯一的固定值，不带尾斜线。应用只应信任自己的网关，并负责生成正确的链接、跳转、静态资源和 Cookie 路径。未启用的配置保持原有渲染、匹配和请求头行为。

## 本地核对策略并打包两个版本

安装依赖后，在交付模块根目录（`delivery/`）用[编辑模板](../../deploy/examples/runtime/prefix/orders.traffic.json)、[初始权重](../../deploy/examples/runtime/multi/orders.json)和[候选权重](../../deploy/examples/runtime/multi/candidate/orders.json)试运行。以下命令只建立符合开放容器倡议（OCI）规范的分流版本制品目录，不启动监听器。请按内部资料保护这些文件。

```sh
umask 077
P=deploy/examples/runtime/prefix
W=deploy/examples/runtime/multi
OUT=$(mktemp -d "${TMPDIR:-/tmp}/vo-gateways-example-XXXXXXXX")
npm run -s runtime -- target "$P"
npm run -s runtime -- pack-route "$P/orders.traffic.json" "$W/orders.json" "$OUT/initial.oci"
npm run -s runtime -- pack-route "$P/orders.traffic.json" "$W/candidate/orders.json" "$OUT/next.oci"
```

下方第一行为策略指纹，用来标识已授权的私有配置。第二、三行是与[多路径示例](gateway-routes.zh-CN.md)相同的初始和候选制品清单摘要。分流包只能调整已授权路径上的权重。即便制品摘要相同，也须独立评审并在主机启用新策略。示例产物与线上材料分开保管。

```text
sha256:2ed4f80c6b9c60aa7d016f881c94da49ea793a54d1d9ca466ae71b04d0043853
sha256:8024dcdc8d17bdd8f5067ff51f060b7d5a54658837720c1b6cbcb3d4882733e0
sha256:1dde08a9f016352476f0ecf279b9b33408438463bcb4d36b281f31a479af9d78
```

## 启用或迁移接收器

1. 启用前同步升级工作台、接收器和持续集成（CI）工具。已有目标先完成在途发布和回执对账，暂停下发并停止接收器。备份原策略、网关文件、版本制品、密钥版本、执行日志与接入历史。为新绑定准备新的私有接收器目录与执行日志。同一个监听器只能由一个接收器控制。

2. 将向导下载的 **config.json** 保存在接收器主机，只向授权编辑人员和 CI 提供模板及权重文件。新增目标使用「加入接入方案」。已有目标逐项更新受影响的配置。按[接入方案流程](connections.zh-CN.md)核对 `target` 的完整输出，包括 `profile`。独立保管各版本凭据，并在指定主机挂载与新绑定对应的准确密钥。

3. 将 `R` 设为新接收器目录，`OLD` 和 `NEW` 分别设为独立核验的当前和候选清单摘要。按[主机指南](runtimes.zh-CN.md)将两版制品暂存至指定的 `profile.home`。在网关监听目录之外新建私有目录，核对当前版本的渲染结果。不要重定向覆盖正在生效的文件。任何检查或命令失败时均应暂停操作。

```sh
umask 077
REVIEW=$(mktemp -d "${TMPDIR:-/tmp}/vo-gateways-review-XXXXXXXX")
npm run -s runtime -- target "$R"
npm run -s runtime -- check "$R"
npm run -s runtime -- render "$R" "$OLD" > "$REVIEW/current-route"
```

4. 按变更流程核对域名、前缀、授权目标和路径，按[各引擎的主机操作](runtimes.zh-CN.md)安装、验证已评审的站点并重载或启动该专用网关。恢复下发前核验当前版本与候选版本。只有确认当前摘要一致后才导出模板。

```sh
npm run -s runtime -- inspect "$R"
npm run -s runtime -- inspect "$R" "$NEW"
npm run -s runtime -- traffic "$R" "$OLD" > "$REVIEW/orders.traffic.json"
```

确认 `healthy` 为 `true`，核对目标指纹以及两版 `stripPrefixes`。本例按顺序返回 `["/orders/", "/billing/"]`。移除前缀的上游应在请求头携带已授权前缀时，对相对健康路径返回 HTTP 2xx。接收器经运行中的网关访问完整公开路径，检查响应的 `X-VibeOne-Release` 和 `X-VibeOne-Route`。启用后，路径标记包含根据转发方式生成的后缀。不符时可能仍在运行旧配置，应暂停操作，核对生效文件、服务、域名与标记。

## 调整权重或恢复原配置

启动已核验的接收器和工作台，执行运行检查与独立[业务验收](business-checks.zh-CN.md)。进入「调整分流」，导入已导出的模板，核对只读路径示例、修改百分比并比较全部路由。与近期主机证据不符时会阻止导出。证据缺失或过期时先重新核对主机。CI 需独立固定已批准的模板与目标，模板本身没有授权能力。

按[评审与回滚流程](gateway-routes.zh-CN.md)核对各路径的转发方式和百分比，经独立审批下发一次，对账回执并重跑两项检查。普通发布回滚会在原转发策略下恢复所有路径的权重。恢复转发策略时，应先完成在途任务对账，确认实际生效摘要，按变更流程恢复对应的已批准接收器、网关文件、密钥与[工作台绑定](connections.zh-CN.md)。若期间权重变化，需重新渲染并评审拟生效摘要。恢复服务前检查实际监听器和业务路径。

## 复验四款网关

使用临时 Linux 主机，按[运行时演练](runtimes.zh-CN.md)备齐工具、systemd 用户会话和 HAProxy 路径。本次仅测网关，可将上文两个不同的示例清单摘要分别设为 `OLD` 和 `NEW`。脚本校验回环参数，自建制品、临时服务和 HTTP 监听器。保留命令末尾的四款网关编号以限定运行范围。

```sh
npm run verify:runtimes -- --disposable 127.0.0.1:5050/vo/orders "$OLD" "$NEW" nginx traefik caddy haproxy
```

隔离 Debian 13 上的 NGINX 1.26.3、Traefik 3.8.3、Caddy 2.11.9 和 HAProxy 3.0.11 共 16 组通过。每款分别验证原有单路径、三路径，以及移除前缀的单路径和混合三路径。主路径初始 20 次全蓝，发布后 5 蓝 15 绿，回滚后 20 次全蓝。覆盖嵌套路径、查询参数、请求头替换、重复投递抑制及每组两份鉴权回执。实际 TLS 入口、应用跳转、访问控制与生产流量仍需单独验收。
