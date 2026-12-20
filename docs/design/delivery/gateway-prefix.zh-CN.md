# 将网关公开前缀转发到上游根路径

[网关路由](gateway-routes.zh-CN.md) · [接收器](receiver.zh-CN.md) · [探针预算](gateway-probe-budget.zh-CN.md)

应用常在公开的 `/orders/` 路由下提供 `/` 和 `/healthz`。支持按路径保留原路径，或仅移除已授权的前缀。未启用时保留原有生成字节、状态格式、指纹和路由行为。沿用受信 TLS 入口、独立域名及回环监听器。入口负责认证、确保 URL 规范并拒绝含糊路径。路径不承担授权。

## 策略与参考实现

参考 [Gateway API 路径修改器](https://github.com/kubernetes-sigs/gateway-api/blob/main/apis/v1/httproute_types.go)及[重写指南](https://gateway-api.sigs.k8s.io/guides/user-guides/http-redirect-rewrite/)。先匹配最长完整路径段。对启用的 `/orders/` 路径，`/orders` 和 `/orders/` 均转为 `/`，`/orders/42?detail=1` 转为 `/42?detail=1`，`/orders-old` 不会匹配。前缀仅移除一次。嵌套路径各自决定。仅支持规范路径，因各引擎规范化方式不同，入口需拒绝含糊编码、点路径段、反斜线和连续斜线。

| 引擎 | 生成方式 |
| --- | --- |
| NGINX | 精确匹配和以斜线结尾的 location 配对。在 [proxy_pass](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) 使用固定 `/` 取代匹配的规范化路径，关闭移除前缀时的自动代理重定向。 |
| Traefik | 先用 [StripPrefix](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/stripprefix/)，再用[请求头中间件](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/headers/)覆盖[内置实现](https://github.com/traefik/traefik/blob/v3.8.3/pkg/middlewares/stripprefix/strip_prefix.go)追加的值。避开已弃用的斜线选项。 |
| Caddy | 按顺序使用区分大小写的匹配条件。在命中规则中使用 [uri strip_prefix](https://caddyserver.com/docs/caddyfile/directives/uri) 和 [header_up](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。见 [Caddy 重写源码](https://github.com/caddyserver/caddy/blob/master/modules/caddyhttp/rewrite/rewrite.go)。 |
| HAProxy | 先完成后端选择，处理无尾斜线的精确路径，再用安全路径段生成固定锚定的 [replace-path](https://docs.haproxy.org/3.0/configuration.html#http-request%20replace-path) 将带斜线前缀替为 `/`，保留查询参数。 |

启用此选项的接收器应在所有路径上清理客户端传入的 `X-Forwarded-Prefix` 及下划线别名。移除前缀的路径将标准请求头设为去掉尾斜线后的固定前缀。链接、重定向、静态资源及 Cookie 路径由应用负责。源站资源、管理端点及管理请求头仍由外部入口隔离。

只允许在私有配置中用 `stripPrefix: true` 启用。单路径在顶层设置，多路径分别在 `paths` 项内设置。禁止移除 `/`、在多路径顶层设置、输入正则、替换文本、命令或请求头。此选项改变策略指纹。先对账在途任务，再批准新的绑定，明确渲染并重载策略。制品仍只含授权路径及权重。策略变更须独立于普通分流回滚。

本地编辑模板只读显示各路径模式。启用后在运行版本上返回可选 `stripPrefixes` 名单，拒绝未绑定项、重复、根路径、顺序不符及当前和候选模式不同。与近期有效参照核对，并在关闭时匹配已签名方案。验证状态读取仍满足 16 KiB 预算。原有运行目标、SDK 签名和 OCI 文件格式保持不变。

网关在线探针始终请求完整公开路径。移除前缀时，上游直连探针使用固定相对健康路径及已批准的请求头。去重键纳入该请求头，避免两个不同公开挂载合并为同一次验证。线上响应使用独立的路径标记绑定移除的前缀，即便重新绑定时制品摘要相同也要核实。生产环境仍需独立业务检查。

## 界面与验收

在现有向导的路径字段旁使用紧凑复选项**转发时移除前缀**。展示网关和上游实际健康路径及根路径限制。切换引擎、增加第二条路径或退回单条时保留选择。选中后将前缀改为 `/` 应要求明确修正，保留输入并聚焦错误。核对页逐条列出模式。分流调整、变更及回滚对比只读显示相同选择。沿用原有字体、细边框、表单间距与明暗主题焦点。

应用开发前单独渲染原型，覆盖 1440、1280、390 和 320 像素，验证明暗、空值及错误、键盘选择和重试、加载、变更及回滚对比并目检截图。成品验证表单、配置及模板下载、篡改、旧版生成字节、探针和四种引擎的真实回环流量。演练完整及无尾斜线路径、嵌套、伪造请求头、查询参数、签名切换和回滚。

## 验证记录

实现前已在独立原型验证深浅主题与 1440、1280、390 和 320 像素宽度，含键盘纠错与回滚。实现后类型检查、构建、74 项定向 Node 测试、18 项 Chrome 场景和 5 组相关原型均通过。已使用项目打包工具核对浏览器下载产物，并通过命令行验证两版示例的暂存、渲染、导出与重新打包。

[隔离 Linux 演练](../../guides/gateway-prefix.zh-CN.md)在 Debian 13 上验证 NGINX 1.26.3、Traefik 3.8.3、Caddy 2.11.9 和 HAProxy 3.0.11，共 16 组通过。每款覆盖原有单路径及多路径、移除前缀的单路径与混合部署。验收包含签名发布和回滚、实际请求路径、路由标记、伪造请求头、加权流量与鉴权回执。测试仅使用回环 HTTP，未接入客户入口。

## 增删路径时的键盘焦点

各宽度和深浅主题均保持原有的路径选择器、前缀输入框、复选框及双行预览的顺序和样式。添加路径后，新字段就绪时立即聚焦前缀。移除路径后聚焦路径选择器，回到单路径时聚焦保留的前缀。通过 [React 布局副作用](https://react.dev/reference/react/useLayoutEffect)在绘制前只执行一次。普通编辑与校验沿用既有行为。

空值或无效前缀仍禁用移除前缀选项。输入 `/billing/` 后立即按 Tab 和空格，操作应落在复选框上，路径末尾不应多出空格。两行预览应为 `/billing/private-health` 和 `/private-health`。分别在新增行首次渲染时和按键后核对焦点。四种网关的实现和生成文件保持不变。
