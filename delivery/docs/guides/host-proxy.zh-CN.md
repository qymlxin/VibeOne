# 通过 HTTPS 发布 VibeOne 主机

[English](host-proxy.md) · [安装](install.zh-CN.md) · [部署向导](installer.zh-CN.md) · [运维](operations.zh-CN.md)

适用于 Linux 单机上的私有 VibeOne 工作台。选择同机专用的 NGINX 或 Traefik 监听器之一，由它在 443 端口终止 TLS，并通过 IPv4 回环地址转发 HTTP。现有共享网关、业务项目的流量策略与集群入口单独管理。禁止发布演示环境。

## 1. 核对站点和服务

在主机安装方案中填写实例代号（如 `shop`），用真实域名替换 `desk.corp.test`，再选一个空闲后端端口（如 `4318`）。实例代号以小写字母开头，最多 24 位，只含小写字母、数字及内部连字符。填写完整小写域名，去掉协议、通配符、端口、尾点和路径。回环端口范围为 1024–65535。审查后下载代理文件。无需向安装服务发送证书、凭据或站点数据。

如使用 systemd 或 PM2 管理主机进程，在受控环境中核对以下参数。若参数变更，使用已安装的进程管理器重启服务。Compose 部署通过只发布至回环地址的端口映射到容器，保留原有容器内部监听配置。

```dotenv
VIBEONE_BIND=127.0.0.1
VIBEONE_PORT=4318
VIBEONE_ORIGIN=https://desk.corp.test
```

后端端口只在本机开放。443 仅允许已授权网络访问。切换前确认域名记录指向该监听器。NGINX 样例监听 IPv4，只有在 IPv6 链路实测通过后才能发布 IPv6 记录。80 端口保持关闭。该方案要求客户端直接连接入口。本机转发隧道或会改写客户端地址的上级代理可能绕过探针的来源限制。

## 2. 准备一组完整配置

由企业管理站点专用证书，证书的使用者备用名称需包含公开域名。将站点证书和后续中间证书依次放入 `/etc/vibeone/tls/shop/fullchain.pem`，配套私钥放入 `/etc/vibeone/tls/shop/privkey.pem`。将 `shop` 换成已确认的实例代号。按需仅授予代理身份读权限，例如目录属主为 root、模式 `0750`，文件模式 `0640` 且属组仅限代理服务。应用账号、下载文件和支持包均不得接触私钥。由授权客户端信任相应 CA。

以下路径适用于专用安装。将上一个可用版本的完整配置备份到受监视目录和导入目录之外，限制访问权限。请勿覆盖共享主配置。站点文件仅允许管理员修改。确认其他目录、环境变量和启动参数不会启用额外提供器、请求日志、链路采集、缓存或受信任的转发代理。

| 代理 | 主配置及其安装位置 | 生成的站点文件 |
| --- | --- | --- |
| NGINX | [nginx.conf](../../deploy/examples/host/nginx.conf) 安装至 `/etc/nginx/nginx.conf` | `/etc/nginx/vibeone/shop.nginx.conf` |
| Traefik | [traefik.yml](../../deploy/examples/host/traefik.yml) 安装至 `/etc/traefik/traefik.yml` | `/etc/traefik/vibeone/shop.traefik.yml` |

**NGINX** 使用 server 配置片段。先确认目录内确有已审查的站点文件。通配符匹配为空时语法检查仍可能通过，但站点无法访问。使用对证书和私钥有读取权限的身份执行下列检查。通过后才可用进程管理器启动或重载专用服务。

```sh
nginx -t -c /etc/nginx/nginx.conf
```

**Traefik** 通过 `--configFile=/etc/traefik/traefik.yml` 读取静态文件，文件提供器监视 `/etc/traefik/` 下的 `vibeone/` 目录。生成的站点定义了严格的默认 TLS 策略，该目录只放一个站点。先在同一文件系统的监视目录外完成文件写入，再原子移入。启动专用服务，若静态配置有变则重启。Traefik 3.8.3 需要在运行后验证路由。仅凭进程存在无法确认加载了证书、路由已生效或选中了正确后端。

## 3. 用户接入前验证

在代理主机上将所有示例域名替换为实际值。检查通过回环地址连接，同时保留真实 HTTPS 名称用于证书校验。使用系统信任库或批准的 CA 证书集。禁止关闭证书校验，避免跟随重定向。生成的 Traefik 检查命令也适用于已启用的 NGINX。

```sh
curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' --resolve desk.corp.test:443:127.0.0.1 --write-out ' (HTTP %{response_code})\n' https://desk.corp.test/readyz
```

结果应为 `{"status":"ready"} (HTTP 200)`。就绪端点检查数据库访问，会跳过应用的常规 Host 校验。还需确认下面三个路径均为 HTTP 200，再打开实际站点核对工作台身份。

```sh
for path in / /api/session /THIRD_PARTY_NOTICES.json; do
  curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' \
    --resolve desk.corp.test:443:127.0.0.1 --output /dev/null \
    --write-out 'HTTP %{response_code}\n' "https://desk.corp.test$path"
done
```

旧版 NGINX 站点升级 VibeOne 后，请重新生成并审查 server 片段。旧片段可能拒绝显式携带默认 HTTPS 端口的请求。验证并重载后，下列命令应返回 HTTP 200。Prometheus 客户端可能使用这种 Host。Traefik 只需升级应用并保留现有的 Host 透传服务。安装域名仍不含端口，浏览器源仍为 `https://desk.corp.test`，不允许其他端口。

```sh
curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' \
  --resolve desk.corp.test:443:127.0.0.1 --header 'Host: desk.corp.test:443' \
  --output /dev/null --write-out 'HTTP %{response_code}\n' https://desk.corp.test/api/session
```

在另一台获授权的客户端检查 DNS 和登录页。无凭据时 `/api/session` 应返回空用户。使用测试账号登录，确认能访问预期项目，登录 Cookie 带有 `Secure`、`HttpOnly` 和 `SameSite=Strict`。再开启独立匿名会话，确认没有项目数据残留。不要把 Cookie、密钥或回调 URL 粘贴到工单或命令历史。

在同一外部客户端执行以下检查。即使带有伪造转发头，每条探针也应被拒绝，预期为 403、404 或因编码被拒绝返回 400。任何 2xx、重定向或上游健康响应均需阻止发布。测试期间禁用本机隧道。

```sh
for path in /readyz /healthz /api/../readyz /%72eadyz; do
  curl --disable --silent --show-error --max-time 10 --noproxy '*' --path-as-is \
    --header 'X-Forwarded-For: 127.0.0.1' --output /dev/null \
    --write-out 'HTTP %{response_code}\n' "https://desk.corp.test$path"
done
```

## 4. 运行与恢复

- 站点从根路径提供 `/`、`/index.html`、`/assets/`、`/THIRD_PARTY_NOTICES.json` 和 `/api/`。身份提供商的 OpenID Connect 回调地址应为 `https://desk.corp.test/api/oidc/callback`。保持查询串、正文、授权、Cookie、签名和浏览器 Origin 原样转发。应用继续执行成员权限和同源校验。若出现 403 或 421，核对公开域名、源与浏览器 URL。出现 413 说明超出全局 512 KiB 或应用更低的限制。

- 配置对包括静态资源在内的代理内容统一设置 `Cache-Control: no-store`，关闭访问日志并丢弃代理诊断。使用受控服务状态检查及 VibeOne 审计记录排障。独立监测证书到期。真实请求下避免抓取载荷或开启调试日志。匿名流量可能共享后端回环地址的限流额度，保持转发头不受信任。

- 出现 502 时检查进程管理器和本机后端端口。若 `/readyz` 返回 503，检查数据库访问。排查期间保持后端端口私有。轮换证书时准备好匹配的证书和私钥，重新验证并重载 NGINX 或重启 Traefik，再确认实际提供的证书并重复上述检查。动态目录之外的更新可能无法被文件监视识别。

- 验证失败时先停止向新入口导流。恢复上一次确认的配置、仍然有效的配套证书和私钥以及对应的应用源地址和端口。验证后用同一管理器重新启用，完成本机与外部检查才恢复流量。不要改动应用数据库或项目部署计划。

## 复现隔离验收

在装有服务端依赖的源码目录中，使用隔离 Linux 主机、Node.js 22.18+、OpenSSL、NGINX 和 Traefik。将程序放入 `PATH`，以非特权账号运行。演练使用临时证书与文件、回环高端口、内存 VibeOne 服务及第二个回环来源地址（`127.0.0.2`）。不访问身份提供商、GitHub 或客户实例。

```sh
VIBEONE_HOST_PROXY_LAB=loopback node --experimental-strip-types --test tests/host-proxy.test.ts
```

在 Debian 13 上，NGINX 1.26.3 和 Traefik 3.8.3 共 6 项全部通过。4 项契约检查与两组真实代理演练覆盖登录、Bearer 与会话 Cookie、保留查询并安全重定向的无效 OpenID Connect 流程、有效与篡改签名、524288 和 524289 字节消息、伪造及规范化探针路径、私密日志标记。另在 443 端口将两款代理分别与 systemd 257 和 PM2 7.1.4 配对。4 组均通过认证、Host 与 Origin 检查、私有响应、就绪检查、真实 `SHOP-1` 记录及告知文件验证。两款代理均在上游停机期间返回 502，重启后恢复。客户仍需验证自有 DNS、证书信任、登录提供商与防火墙。
