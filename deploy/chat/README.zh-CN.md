# 使用 PostgreSQL 和 HTTPS 部署聊天服务

[English](README.md) · [Host v1](../../docs/design/chat/host-v1.zh-CN.md) · [服务端设计](../../docs/design/chat/server-host.zh-CN.md) · [执行节点](../../docs/design/chat/execution-node.zh-CN.md)

## 部署边界

[Docker 多阶段构建](https://docs.docker.com/build/building/multi-stage/)沿用[分布式构建](../cluster/Dockerfile)固定的 Go、Rust 和 Node 工具链。最终镜像以非特权用户运行，仅包含 Go 聊天 Host、CA 证书和 `npm run build:chat` 生成的 React/WebAssembly 静态文件。App 目录默认空白。运行镜像不包含模型 SDK、Node 运行时、桌面壳、交付服务或模型凭据。浏览器与 Electron 连接同一来源。可稍后接入独立执行节点，此前消息保留在队列。

隔离构建只为网页与 CLI 共用的[团队预设文件](../../packages/chat-presets/teams.json)增加单文件规则，保持仓库其他内容的排除范围。验证从 HTML 入口开始，经 TLS 读取 `/assets/` 下最多 32 个不同的本地 JavaScript 文件。工作台可在登录后加载，需跨文件核对预设标识和 Rust WebAssembly。缺少资源或模块不符时失败。不跟随任意网址，不给静态文件附加凭据，不在日志中输出渲染后的配置。

本地 Compose 示例只绑定 `127.0.0.1:8443`。NGINX 负责 TLS 并[保留请求的 Host](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) 和 Origin。不开启 HTTP 回退，不自动重试转发请求。只有网关发布端口。两个 Go 副本共享 PostgreSQL 16 数据卷。通过独立的[内部网络](https://docs.docker.com/compose/how-tos/networking/)隔离网关与数据库。Host 在[数据库就绪检查](https://docs.docker.com/compose/how-tos/startup-order/)通过后启动。各副本通过数据库锁协调迁移，使用独立的结构所有者账号，没有集群管理权限。健康检查同样受来源校验保护。

## 本地演练

准备 Docker Engine、Compose v2、支持 `-addext` 的 OpenSSL，以及仓库外的私有目录。在仓库根目录执行。选用空闲的非特权端口。初始化脚本只创建新目录，不覆盖已有目录。

```sh
base=$(mktemp -d)
trial="$base/chat"
sh deploy/chat/new-instance.sh "$trial" 8443
chat_compose() {
  docker compose --env-file "$trial/instance.env" -f deploy/chat/compose.yaml "$@"
}
chat_compose config --quiet
chat_compose build api
chat_compose up -d --no-build
curl --fail --cacert "$trial/tls/server.crt" https://127.0.0.1:8443/healthz
```

等待网关和两个 API 就绪再检查，地址和端口必须完全匹配。生成的短期证书仅用于隔离演练。连接浏览器或 Electron 前，换用受客户端信任且包含相同 IP 主题备用名称的证书。妥善保管 TLS 私钥、数据库密码和个人密钥。保持 TLS 验证开启，不要在日志中输出渲染后的 Compose 配置或环境文件。使用没有预设 `VO_CHAT_*` 和 Compose 覆盖项的独立终端。

[示例策略](project.json)引用生成的 `VO_CHAT_OWNER` 和 `VO_CHAT_VIEWER` 凭据。`VO_CHAT_NODE` 只供机器使用。将它作为 `CHAT_NODE` 传给项目 `VO` 的独立执行节点，模型密钥仅放在该节点。自定义策略可把 `VO_CHAT_POLICY` 指向绝对 JSON 文件，并在 API 服务显式映射所需环境变量。需要外置网页时，将 `VO_CHAT_WEB` 指向经过审核的静态构建目录，在基础 Compose 文件之后追加 `-f deploy/chat/web.yaml` 只读挂载。各副本应使用同一构建与策略。文件需允许 UID 65532 读取。App 包与网页同源，按受信代码管理。

`chat_compose down` 会保留数据。保留私有目录和 Compose 项目名以便再次连接。[PostgreSQL 初始化脚本](https://github.com/docker-library/docs/blob/master/postgres/README.md)仅在空数据目录执行。替换环境文件不会轮换已有数据库密码。先备份再变更，为数据库结构或网页版本切换预留维护窗口。企业上线前需接入托管证书、密钥注入、加密数据库专网并完成恢复演练。

## 临时验证

- `python3 deploy/chat/verify.py --config` 只校验两套 Compose 配置，无需启动守护进程。
- `python3 deploy/chat/verify.py` 在本机 Docker Engine 构建镜像，创建独立项目，验证 TLS、来源、权限、空插件目录、持久写入和服务重启后的请求重放。只清理本次创建的容器、卷、网络、镜像标签和临时文件。
- `python3 deploy/chat/verify.py --native` 使用本地二进制程序和独立 Unix 套接字上的全新 PostgreSQL 实例执行相同的 HTTPS 和持久性检查。需安装 Go、Rust 和 wasm32-unknown-unknown 目标、Node 22.18+、NGINX 1.27.3+、OpenSSL 与 PostgreSQL 16 工具。可用 `PG_BIN` 指定路径。此模式无法验证镜像分层和容器网络。
