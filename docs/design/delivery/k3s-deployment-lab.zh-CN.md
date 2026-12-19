# 在临时 K3s 上演练 Deployment 接收器

## 现有行为与验证目标

沿用 [Deployment 接收器](kubernetes.zh-CN.md)、签名 CloudEvents、Kubernetes 条件补丁、执行日志与回执协议。现有镜像发布页已展示绑定目标、获批摘要、回退版本与回滚流程。此次验收由管理员在独立进程中执行，界面、交互状态、应用合同和生产驱动都不变，继续复用已有原型和发布页。

对照 [Deployment 完成条件](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#complete-deployment)、[镜像拉取策略](https://kubernetes.io/docs/concepts/containers/images/#image-pull-policy)、[JSON Patch 前置条件](https://kubernetes.io/docs/reference/using-api/api-concepts/#http-patch-using-json-patch) 及 kubectl 的开源 [set image](https://github.com/kubernetes/kubectl/blob/master/pkg/cmd/set/set_image.go) 和 [rollout status](https://github.com/kubernetes/kubectl/blob/master/pkg/polymorphichelpers/rollout_status.go)。配合[就绪探针](https://kubernetes.io/docs/concepts/workloads/pods/probes/)与 [ClusterIP 服务](https://kubernetes.io/docs/concepts/services-networking/service/)，逐版核对真实业务响应。

## 隔离范围

管理员先在一次性 Linux K3s 上准备全新 `vo-deployment-lab` 命名空间，仅允许 `vo-orders` 和一个 `api` 容器运行已离线导入、锁定摘要的 `127.0.0.1:5050/vo/orders` 镜像。要求两个不同的摘要及演练标记。禁止命令行透传、镜像拉取、Pod 令牌、外网监听与客户地址。为 `https://127.0.0.1:6443` 配置信任的本地 CA。`10.43.0.149:8080` 仅供演练 Service 使用。命名空间或服务地址已占用时应在创建前停止。

读者仅获 `get`，独立接收器仅获 `get` 和 `patch`，均用 [resourceNames](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources) 限定对象名称。要求准确 UID 及独立私有短时凭据。Kubernetes RBAC 限定对象和动词，现有驱动约束镜像字段、注解与乐观并发，生产环境仍需准入控制。执行日志使用全新私有目录，接收器与回执端仅监听回环地址。

## 通过条件

- 核实初始就绪摘要和旧版响应。篡改请求体、错误 UID 和无效回滚必须在集群写入前被拒。错误回退摘要应生成失败回执，且无变更。

- 对新版镜像重复提交同一签名请求，核实仅有一次已确认变更、一份成功回执以及新的已观测代次。独立验证多次新版响应。对同一发布另行签名下发回滚，核对原摘要与响应。检查准确的 PATCH 次数及回执数，重复请求不能重复变更。

- 发生目标漂移、回执缺失、代次不符或响应不明确时停止，禁止自动重放写操作。隔离集群管理员可查看私有日志，核实后只清理演练命名空间。
