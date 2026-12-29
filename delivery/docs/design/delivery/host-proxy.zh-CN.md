# VibeOne 私有主机的 HTTPS 入口

## 范围与职责

由[安装向导](installer.zh-CN.md)离线生成可审查的文件。企业负责专用 Linux 监听器、域名、证书链、私钥、进程管理与回退。选择一个反向代理，由其终止外部 TLS 并转发至同机 VibeOne。本契约仅生成数据，沿用主机安装向导的预览、编辑后失效与下载交互，向导负责原型与浏览器验证。本次不新增页面、部署动作、证书签发、公开探针或 SDK 通信方式。

`prepareHostProxy` 仅接收 `proxy`、`release`、`hostname` 和 `port`。代理仅可选 `nginx` 或 `traefik`。实例代号为 1 至 24 位，以小写字母开头，只含小写字母、数字和内部连字符。域名采用 Compose 的 DNS 校验规则并排除示例名。端口接受十进制 1024 至 65535。插值前拒绝非法输入且不回显其内容。`Output` 包含 `file`、`content` 和只读 `check`，禁止传入模板、路径、监听器、凭据、命令、其他上游或公开 URL 端口。

## 路由设计

唯一站点为 `https://hostname` 的 443 端口，开放 `/`、`/index.html`、`/assets/`、`/THIRD_PARTY_NOTICES.json` 和 `/api/` 以及对应子路径。唯一上游是 `http://127.0.0.1:port`。应用检查 Host、Origin、Cookie、Bearer 和签名消息，代理需保留这些值及回调查询串。保留应用全局 512 KiB 上限及各接口更严格的限制。关闭响应缓存、重试策略、访问与请求诊断日志。禁止上级代理、信任转发网段、PROXY 协议及继承内容采集的中间件。`/healthz` 和 `/readyz` 仅接受 TCP 对端直接来自 `127.0.0.1` 的请求。禁止在入口前放置公开隧道或其他本机转发服务。

按 [NGINX HTTPS](https://nginx.org/en/docs/http/configuring_https_servers.html) 推荐的默认服务器方式[拒绝未知握手](https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_reject_handshake)。匹配[规范化路径](https://nginx.org/en/docs/http/ngx_http_core_module.html#location)，其余请求显式拒绝。通过[代理请求头](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)保留原始 Host，[proxy_pass](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_pass) 不替换 URI。对照 [1.26.3 代理实现](https://github.com/nginx/nginx/blob/release-1.26.3/src/http/modules/ngx_http_proxy_module.c)。将 `shop.nginx.conf` 作为 server 片段放在 `/etc/nginx/vibeone/`。用 `nginx -t` 检查已安装的完整主配置，再单独验证 HTTPS。

Traefik 3.8.3 使用专用 `websecure` 入口和受监视的[文件提供器目录](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/file/)。在 `/etc/traefik/vibeone/` 仅放一个 `shop.traefik.yml`，定义一组严格的默认 TLS 参数与[保留 Host 的服务](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/)。对照[路径规范化](https://github.com/traefik/traefik/blob/v3.8.3/pkg/server/server_entrypoint_tcp.go)与 [ClientIP 匹配](https://github.com/traefik/traefik/blob/v3.8.3/pkg/muxer/http/matcher.go)实现。采用[有界请求缓冲](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/buffering/)与[响应流式转发](https://github.com/traefik/traefik/blob/v3.8.3/pkg/middlewares/buffering/buffering.go)。关闭[访问日志](https://doc.traefik.io/traefik/reference/install-configuration/observability/logs-and-accesslogs/)并丢弃进程诊断。[命令行](https://github.com/traefik/traefik/blob/v3.8.3/cmd/traefik/traefik.go)没有针对该组合的离线校验命令。启动后用 [curl --resolve](https://curl.se/docs/manpage.html#--resolve) 配合系统信任、回环地址及真实 TLS 服务名核验，分别检查就绪响应与公开应用。

## 交付验证

证书与私钥固定为实例目录 `/etc/vibeone/tls/shop/` 下的 `fullchain.pem` 与 `privkey.pem`。测试输出、体积与命名边界、非法输入和命令安全。在显式启用的隔离 Linux 演练中仅替换临时路径和回环端口。使用临时 TLS 证书、真实内存服务与两款代理程序，覆盖匿名与认证访问、异源拒绝、签名消息字节边界、回调查询保真、来源地址伪造、探针规范化变体、错误主机、缓存控制及日志哨兵。全程不接触客户流量、站点文件或外部系统。

## 验收记录

[主机代理指南](../../guides/host-proxy.zh-CN.md)记录了命令与边界。本机 macOS 上 NGINX 1.27.5 通过，第二个回环监听器使用 `::1`。Debian 13 上的 4 项契约检查及 NGINX 1.26.3、Traefik 3.8.3 两组协议演练均通过，包括以 `127.0.0.2` 模拟外部来源。演练将进程文件及诊断输出限制在临时目录内，NGINX 使用单个工作进程。另有 4 组安装在 443 端口分别搭配 systemd 257 和 PM2 7.1.4，客户端显式信任临时证书，包括停机与恢复验证在内全部通过。未变更公开 DNS，未接入真实客户认证，未代客户签发证书。

## HTTPS 主机与国际化安装域名

[Prometheus 2.53 抓取目标实现](https://github.com/prometheus/prometheus/blob/v2.53.3/scrape/target.go#L207-L216)可能保留目标中的显式端口。两份 Prometheus 示例均指定 `delivery.example:443`。有效项目令牌使用纯域名时请求成功，但生成的 NGINX 配置会对含显式默认端口的 Host 返回 421，应用拒绝并返回 403。依据 [HTTP 同源比较](https://www.rfc-editor.org/rfc/rfc9110.html#section-4.3.1)，仅当站点为默认 HTTPS 端口时，接受忽略大小写的既定主机名及其后附字面量 `:443` 的形式。其他指定端口和回环 HTTP 继续精确匹配。禁止依据转发头推断公开源或放宽浏览器 Origin 要求。

使用首尾锚定的 [NGINX 条件](https://nginx.org/en/docs/http/ngx_http_rewrite_module.html#if)，将域名中的点按字面量匹配，继续转发原始 Host。保留 Traefik 现有的 Host 透传。使用 Node 的[原始请求头键值对](https://nodejs.org/api/http.html#messagerawheaders)识别[重复的 Host 字段](https://www.rfc-editor.org/rfc/rfc9112.html#section-3.2)，即使归一化后的映射仅保留首个值也要拒绝。覆盖纯域名、混合大小写、显式 443、其他端口、非法后缀、重复主机、错误 Origin 和 Bearer 权限隔离。保持直连就绪探针行为。

国际化域名使用 `xn--` 开头的 ASCII 标签。单靠 DNS 字符检查会放过 `xn--x.corp.test` 等错误编码，导致服务启动失败。Compose、Helm、Linux 主机服务和两款代理共用站点域名校验。在已有语法限制之后，用浏览器和 [Node.js](https://github.com/nodejs/node/blob/v22.22.0/lib/internal/url.js) 使用的 [URL 标准](https://url.spec.whatwg.org/#concept-domain-to-ascii)解析并核对域名，结果必须与原 ASCII 名称一致。沿用现有字段报错和确认交互，无需新增界面状态。同时在指南记录替换 [Compose 覆盖文件](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/)与更新服务之间中断的处置限制，保持不确定日志受保护。

### 跨浏览器校验证据

Chrome 159 的普通 ASCII URL 构造器接受 `xn--x.corp.test`、`corp.xn--u` 和 `xn--a.test`，Node 22.22 拒绝这三种输入。[Chromium 的主机规范化实现](https://github.com/chromium/chromium/blob/main/url/url_canon_host.cc)区分纯 ASCII 与国际化域名（IDNA）处理流程。仅校验 `xn--` 标签时，使用一个等价的 U+3002 域名分隔符。[Unicode UTS #46](https://www.unicode.org/reports/tr46/) 在 IDNA 处理中将其映射为 ASCII 点。解析结果与已通过语法筛选的原域名完全一致时才接受。等价分隔符仅用于本地解析调用，不改写输入域名，不向安装文件输出 Unicode 域名。使用 Chrome 和 Node 离线验证无效与有效国际化域名。

### 回归验证

修改前，在 Host 中显式填写 HTTPS 默认端口，同一项目指标请求在本机 NGINX 返回 421，在应用返回 403。修改后，Debian 13 上的 NGINX 1.26.3 与 Traefik 3.8.3 通过全部 6 项验收。两者均支持纯域名及大小写不同且带 `:443` 的授权采集请求，拒绝其他端口和域名。离线安装向导在 Chrome 159 上验证字段错误提示、焦点恢复及国际化域名准确输出。另有浏览器对照检查，覆盖 7 个域名和 6 种配置。未修改任何生产代理与 DNS。
