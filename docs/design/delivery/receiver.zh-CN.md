# 部署接收器向导

[接入方案](connections.zh-CN.md) · [运行方式](runtimes.zh-CN.md)

参考 [Portainer 开源项目](https://github.com/portainer/portainer) 及[环境选择](https://docs.portainer.io/admin/environments/add)，先选择目标，再显示对应配置。依据 [Compose 合并顺序](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/)、[NGINX 上游权重](https://nginx.org/en/docs/http/ngx_http_upstream_module.html)、[Traefik 服务路由](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/) 和[浏览器摘要计算要求](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest) 设计约束。

## 交互

在发布与网关目录上方提供单一入口。弹窗固定操作区、步骤标题，正文可滚动。沿用紧凑排版、弱分隔线、键盘焦点和主题色。首屏用分组网格展示容器、进程、网关与 Kubernetes。第二步填写环境、业务负责人、CI 包名、平台与接收器地址、独立健康地址、生产标识和可选 CI 接入。第三步只显示对应运行参数。最后列出环境与资源编号、检查目标、策略摘要或部署 UID、凭据挂载位置，支持下载配置并明确加入方案。返回时保留输入，隔离不同引擎字段，提交前定位错误。表单不会触发发布。

网关用本地文件将上游名称绑定到固定主机与端口。用实时比例条和数字显示总量，权重 0 表示备用。启用 1 至 8 个上游，用正整数分配 100%。版本制品中单独导出启用的名称和权重。调整路由只产生候选版本，仍需构建、检查和授权才能发布。

## 边界与验收

在本地使用与接收器命令相同的约束、规范化顺序和指纹输入生成 config.json。可手填摘要或在安全上下文中选择本地基准文件计算。文件内容、私有目录和上游地址不进入接入方案、网络请求或浏览器存储。公开作用范围、仓库或路由、标识、服务地址和摘要只向管理员展示。Kubernetes 读写凭据分开。限制环境与生成的资源编号，禁止覆盖现有项，相关草稿一次加入。最终以主机核对为准。

先验证原型的大小屏、明暗主题、无效输入、键盘导航、重试、下载和编号冲突。再用接收器和实例加载器核验生成物，拦截请求检查本地字段，验证分流权重、控件可访问性和错误恢复。
