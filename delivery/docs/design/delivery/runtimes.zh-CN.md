# 主机发布与网关流量

延用 Kubernetes 已有的需求、独立评审、签名 CloudEvent、持久化尝试记录及发布后检查。每个环境仅有一个写入目标。同一已验证制品的多个独立审批步骤可按晋级路径串联。工作台不持有 Docker 套接字、SSH 密钥、特权服务管理器或远程命令输入框。

## 运维约定

由独立系统账户在目标附近运行专属接收器。运维人员绑定引擎、具名工作负载、作用范围、包名和本地策略 SHA-256 指纹。下发、回执和实时读取分别使用不同凭据。CI 用含有不可变 OCI 清单摘要的包地址证明制品。回退摘要必填且不能与新版本相同。变更前须备齐并核验两个版本。主机及路由包通过 OCI 清单绑定排序后的文件清单。禁止解压网络输入、下载脚本或执行 Shell 表达式。

参考 [Coolify](https://github.com/coollabsio/coolify)、[Dockge](https://github.com/louislam/dockge) 和 [Capistrano](https://capistranorb.com/documentation/getting-started/structure/) 划分服务控制范围。

- [Docker](https://docs.docker.com/reference/cli/docker/container/run/) 和 [Podman](https://docs.podman.io/en/latest/markdown/podman-run.1.html) 使用固定端口和隔离配置替换有受管标记的无状态专用容器，核验前保留上一个实例。[Compose](https://docs.docker.com/reference/cli/docker/compose/up/) 只更新固定项目中的一个服务，不构建、不拉取、不改依赖。[Swarm](https://docs.docker.com/reference/cli/docker/service/update/) 更新指定副本服务并核验收敛。

- [PM2](https://pm2.keymetrics.io/docs/usage/application-declaration/) 和 [systemd](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) 原子切换当前版本链接，重载具名应用或重启用户服务，核对进程管理器状态及运行服务返回的版本标记。

- [NGINX](https://nginx.org/en/docs/control.html) 与 [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/file/) 渲染一个 HTTP 虚拟主机及路径前缀。制品仅能按主机白名单选择具名上游和权重。NGINX 重载前检查配置，语法不通过时还原原文件。Traefik 监听配置目录。比对托管文件，使用真实 Host 头从运行中的网关访问路由。边缘运维人员管理 TLS 终止和证书。

## 决策和恢复

候选版本检查预览当前版本和将要执行的变更，可直接复用实测摘要。执行时接收器再次预检，拒绝漂移、缺少制品、策略不符或重复操作。写入变更意图后再操作。结果不明时锁定日志，只允许只读核对或重投回执。已确认上线但不健康的版本应允许单独审批回滚。回执之后再次检查实际目标、运行摘要和独立业务探针，交付证据保留生效的绑定和检查。

## 页面与验证

沿用发布表单和交付记录。先显示引擎、目标和范围，再展示当前版本到候选版本的变化，折叠完整包名与策略指纹，回退版本单独标注。就地提示非法输入、加载、无样本、验证失败和版本过期。隐藏私有路径、变量、源站、密钥及守护进程输出。保留键盘焦点、四横条标识和现有明暗主题。接入前在 320、390 和 1440 像素下验证。用一次性设施复测发布、独立检查、回退、漂移和中断。
