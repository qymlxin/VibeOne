# 更多进程管理器与网关

扩展[主机部署](runtimes.zh-CN.md)，采用 [Supervisor 管理接口](https://supervisord.org/running.html#supervisorctl-actions)、[Caddy 反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)与[管理命令](https://caddyserver.com/docs/command-line)、[HAProxy 配置](https://docs.haproxy.org/3.0/configuration.html)和[主进程重载机制](https://docs.haproxy.org/3.0/management.html)。服务生命周期由 [Supervisor](https://github.com/Supervisor/supervisor)、[Caddy](https://github.com/caddyserver/caddy) 和 [HAProxy](https://github.com/haproxy/haproxy) 各自负责。

1. Supervisor 使用版本目录内的私有 Unix 套接字管理单一预配置程序。查询及重启前校验客户端配置摘要，核对程序名、运行状态和进程号。原子切换版本链接后只重启这个进程，再核验版本响应头。拒绝组选择符和自动寻找配置。

2. Caddy 和 HAProxy 部署在现有 TLS 入口后方，使用各自独立的本地 HTTP 监听。根据锁定的配置和签名版本生成完整路由文件，严格限制域名与路径前缀，拒绝其他请求，按权重分配并覆盖版本响应头。Caddy 使用私有 Unix 管理套接字和支持加权轮询的版本，权重按最大公约数约简。HAProxy 使用主从进程模式并由带重载动作的用户服务托管。每份配置只由一个接收器管理。

3. 重载前使用原生检查，检查失败时恢复精确的原文件。下发后要求本地版本健康及独立的业务检查。明确显示结果不明及配置漂移。使用隔离 Linux 主机验证正反场景、实际流量比例、防重复和回滚。事件不能指定命令或传任意配置文本。

## 页面

在接收器向导的进程组增加 Supervisor，网关组增加 Caddy 与 HAProxy，同步部署方式选择。沿用四步流程，只展示对应的路径、摘要或上游信息，解释私有套接字或用户服务，保留权重合计和确认。发布对照区域使用准确的操作名称，展示预览与回滚。接入实际页面前检查键盘、加载、失败、重试、空数据、长路径、明暗主题和最窄 320 像素布局。

提供可审批候选或替换路由前，检查 Caddy 是否具有准确的加权轮询模块、HAProxy 用户服务是否支持重载。覆盖能力缺失、原生语法检查失败和配置漂移。离线生成文件无需安装运行程序。

Linux 实验发现 NGINX 在允许前缀之外会查找站点目录的首页。非根前缀需生成显式 404 兜底规则，根前缀本身覆盖全部路径。实验中在站点目录放置真实文件以确认仍返回 404。使用旧版生成的非根路径路由时先重新渲染再切换版本。

在接入目录的主机卡片展示全部引擎名称并支持搜索，窄屏在卡片内折行，保留添加按钮。
