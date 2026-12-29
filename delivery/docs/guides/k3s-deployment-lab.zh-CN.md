# 在临时 K3s 上验证 Deployment 发布与回滚

[English](k3s-deployment-lab.md) · [设计](../design/delivery/k3s-deployment-lab.zh-CN.md) · [生产接收器](kubernetes.zh-CN.md)

本演练会**真实修改 Deployment 两次**。只在无客户数据的临时 Linux K3s 主机上操作，准备受信任的本机管理员权限、Node.js 22.18 及以上和仓库依赖。如果 `vo-deployment-lab` 命名空间已存在，或集群内部服务地址 `10.43.0.149` 不可用，应先停止。API 须能通过受信任的 `https://127.0.0.1:6443` 访问。所有命令在该主机的交付模块根目录（`delivery/`）执行。禁止指向共享集群。

## 准备两个离线镜像

准备两个与主机架构匹配、仅用于演练的镜像，以用户 65532 在只读文件系统上监听 8080。`GET /` 应返回 HTTP 200，正文严格为 `old` 或 `new` 加单个换行符。最小构建目录包含可信的静态 BusyBox，可执行 `httpd`，文件名 `busybox`，权限 0555，以及权限 0444 的 `index.html`。两套目录均可使用以下 Dockerfile。

```dockerfile
FROM scratch
COPY busybox /busybox
COPY index.html /www/index.html
USER 65532
ENTRYPOINT ["/busybox","httpd","-f","-p","8080","-h","/www"]
```

演练前先将两个镜像按准确仓库名 `127.0.0.1:5050/vo/orders` 导入 K3s。如果本机已配置仅回环可达的私有仓库，可通过 `k3s crictl pull` 逐个预载完整摘要引用。确认运行时中存在两个仓库摘要，再将 `OLD` 与 `NEW` 分别设为不同的 `sha256:` 摘要，每个含 64 位小写十六进制字符。Pod 使用 `imagePullPolicy: Never`，脚本拒收标签及其他仓库。

## 创建演练资源

仅使用本机 K3s 对应的 `kubectl` 上下文。先核对[生成清单](../../scripts/k3s-deployment-fixture.ts)。仅在新命名空间内创建资源，避免覆盖已有配置。Pod 禁止自动挂载服务账户令牌。两个服务账户分别仅获指定对象的 `get` 和 `get,patch` 权限。Kubernetes RBAC 无法约束可修改字段，[生产环境](kubernetes.zh-CN.md)还需配置准入控制。

```sh
set -eu
umask 077
D=$(mktemp -d)
node --experimental-strip-types scripts/k3s-deployment-fixture.ts "$OLD" >"$D/resources.json"
cat "$D/resources.json"
```

```sh
kubectl create namespace vo-deployment-lab
kubectl -n vo-deployment-lab create -f "$D/resources.json"
kubectl -n vo-deployment-lab rollout status deployment/vo-orders --timeout=90s
kubectl -n vo-deployment-lab get deployment/vo-orders -o jsonpath='{.metadata.uid}' >"$D/vo-orders.uid"
for account in vo-reader vo-receiver
do
  kubectl -n vo-deployment-lab create token "$account" --duration=10m >"$D/$account.token"
done
```

## 运行签名接收器

以 0700 目录和 0600 文件的所有者身份运行一次[演练脚本](../../scripts/k3s-deployment-lab.ts)。必要时使用当前用户可读的 K3s 服务端 CA 副本。回环接收器使用生产部署驱动和新建 SQLite 执行日志，回执由本地测试端点接收。临时生成的签名与回执凭据仅保留于进程内存。

```sh
NODE_EXTRA_CA_CERTS=/var/lib/rancher/k3s/server/tls/server-ca.crt \
  node --experimental-strip-types scripts/k3s-deployment-lab.ts --disposable "$D" "$OLD" "$NEW"
```

隔离 arm64 K3s v1.36.1+k3s1 实测输出四行 `PASS`。以下四组各验证五次独立 HTTP 响应，合计二十次内容符合预期。

1. 初始镜像已就绪，UID 和摘要一致，服务返回 `old`。
2. 篡改请求体、UID 不符、制品未锁定摘要及提前回滚均被拒绝。错误回退版本产生一份失败回执。观测代次保持不变，服务仍返回 `old`。
3. 签名发布令观测代次增加一，副本 1/1 就绪，服务返回 `new`。
4. 另行签名的回滚让下一代次恢复 `old`。重复下发没有重复变更，共观测到两次条件补丁和三份回执。

出错时演练停止。先核查现场对象和私有 `journal.sqlite`，再决定如何处理演练资源。禁止重放结果不明的变更。核实结果且确认命名空间由本次演练创建后，仅删除该命名空间，停用短时令牌并安全清理私有演练目录。本次验证覆盖接收器和集群内服务路径，生产准入策略、外部入口、发布审批和网络控制仍需单独验收。

```sh
kubectl delete namespace vo-deployment-lab
```
