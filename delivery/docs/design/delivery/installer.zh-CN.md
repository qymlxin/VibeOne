# 首次登录前准备私有部署文件

客户在核验后的离线包和项目管理页都能准备部署参数。企业数据由[新实例向导](setup.zh-CN.md)配置，凭据由[安装主机](../../guides/install.zh-CN.md)管理。两处复用同一个本地向导，均不能调用 Docker、集群、镜像仓库或外部接口。

## 调研及方案

采用[Helm Chart 格式](https://helm.sh/docs/topics/charts/)与参数结构校验，无额外依赖、钩子或输入模板求值。参考 [Argo CD 的 HTTPRoute 模板](https://github.com/argoproj/argo-helm/blob/main/charts/argo-cd/templates/argocd-server/httproute.yaml)、[Gateway API](https://gateway-api.sigs.k8s.io/reference/api-types/httproute/)和 [Kubernetes Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/)。可选同一命名空间内现有网关的指定 HTTPS 监听器，或指定 Ingress 类与 TLS Secret。入口使用与站点一致的唯一域名和根路径。默认 ClusterIP 不创建外部入口。禁止通配、路径改写、输入任意注解、跨命名空间引用、签发证书、修改 DNS 或自动接管共享网关。

保留单写[存储](https://kubernetes.io/docs/concepts/storage/persistent-volumes/)和现有 Kustomize 约束。服务镜像固定摘要，单副本 Recreate，启动、存活、就绪检查，只读根目录，UID/GID 1000，不挂服务账号令牌，不注入 Service 环境变量。需事先准备由企业管理、带 project.json 的 ConfigMap、[Secret](https://kubernetes.io/docs/concepts/configuration/secret/)和数据卷声明。配置轮换时显式改变修订标识，触发重建。卸载应用时 Helm 不删除这三项。优先使用可靠文件锁的 ReadWriteOncePod CSI 卷。

Docker Compose 支持相同的不可变引用或精确的 VibeOne 本地交付标签。为现有 compose.yaml 生成限长的[环境文件](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)，只含镜像、HTTPS 来源和非特权本地回环端口。主机独立提供安装目录、UID 和 GID。考虑[环境变量优先级](https://docs.docker.com/compose/how-tos/environment-variables/envvars-precedence/)，总是核对渲染结果。

## 原型与交付

从空白安装方案开始。独立文件采用简洁品牌页头。产品内沿用工作台，仅在集成页给管理员一个入口。两种方式可切换。先填共用站点和镜像，再填对应的依赖和网络配置。实时摘要桌面居右，手机置于下方。区分本地生成与主机部署。预览列出站点、文件名、准确内容、前置确认与不写入的核对命令。编辑后需重新确认。错误与返回编辑均管理焦点。示例明确标注，示例专用地址和镜像替换前不能下载。不保存或记录填写内容。

接线前验证双主题、键盘、滚动、320 至 1440 像素、默认值、方式切换、错误与缺漏、加载和访问失败、预览失效及下载内容。随后验证鉴权页面、禁网离线文件、Compose 渲染、Helm 3/4 检查及打包、结构错误拦截，在一次性 Kubernetes 上验证安装与升级、外部数据留存和可用的入口路由。源码、Chart 和样例均不能包含密钥、kubeconfig 或实际客户参数。

## 集成入口与独立文件

保留原有三个项目操作。在集成概览下加入可通过键盘访问的一行，依次为服务器图标、“安装 VibeOne”、本地准备 Compose 或 Helm 文件的简短说明和箭头。导航仍选中集成，返回时清空草稿。仅管理员看到此行及按需加载的面板，模块加载失败可刷新，其他角色只看到权限说明且不请求面板。沿用工作台字型、焦点环和双主题。

交付包中的独立安装文件内嵌同一表单、字体和标志。使用[内容安全策略](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy)按哈希固定内嵌脚本和样式表，禁用联网、外部代码和表单跳转。新浏览器断网测试预览和实际下载字节。保留旧试点包和旧交付包独立清单核验。
