# 在 Linux 主机上部署 VibeOne 工作台

[English](host-install.md) · [安装向导](installer.zh-CN.md) · [受管应用](runtimes.zh-CN.md) · [实例占用保护](continuity.zh-CN.md)

## 运行方式

部分客户使用独立 Linux 主机和本机 TLS 入口。为 VibeOne 自身新增部署方式，保留独立接收端管理客户应用的能力。[Gitea 服务指南](https://docs.gitea.com/installation/linux-service)将准备和启用服务分开，[systemd 执行手册](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)说明文件访问边界。参考 [PM2 配置](https://pm2.keymetrics.io/docs/usage/application-declaration/)、[单进程实现](https://github.com/Unitech/pm2/blob/master/lib/God/ForkMode.js)与[退出处理](https://pm2.keymetrics.io/docs/usage/signals-clean-restart/)设计单进程 JSON 方案。

每家公司使用独立非特权账号、一套带静态构建的源码、一份实例目录和一个进程。各实例独立域名、端口与账户。固定为 `vo-<name>`、`/opt/vibeone-<name>/current` 和 `/var/lib/vibeone-<name>`。后者包含已核验的 `project.json`、挂载的 `secrets` 和可写 `data`。服务仅需对数据目录可写。沿用数据库独占和 SIGINT、SIGTERM 优雅退出。升级时先停旧进程再切换，禁止集群、滚动重载和多个管理器同时接管同一目录。

systemd 系统服务使用固定账号、严格权限、只读代码与凭据、有限重启策略，不增加特权。PM2 用单一 fork、绝对 Node.js 路径，关闭文件监视，限制重启并预留退出时间。PM2 私有目录在实例外，使用干净环境。两者只在 `127.0.0.1` 提供 HTTP，指定确切的对外 HTTPS 来源。同机反向代理单独审阅，管理 TLS 与转发头。生成物不含凭据、模型密钥、数据库内容或可写代码。

## 准备文件前

实例代号最多 24 位小写字母、数字和内部短横线，首位为字母。沿用 Compose 域名与非特权 TCP 端口约束。Node.js 只可选 `/usr/local/bin/node` 或 `/usr/bin/node`。生成一份服务文件，可另选对应的 NGINX 或 Traefik 入口文件。浏览器逐份核对后下载。主机命令可写入新的私有目录，或按独立参数比对文件字节。两种方式均不安装依赖、不启动服务、不从应用调用命令行、不管理证书、不修改运行中的网关。

## 交互与验证

工作台和独立安装页均增加 Linux 主机选项。保持品牌、双栏文件复核、键盘焦点和双主题。明确返回可恢复之前的安装草稿。显示服务或入口文件选项、实例、域名、端口，辅以账号及目录摘要、单进程说明与同机 TLS 要求。切换文件保留共用字段。出错聚焦字段。复核展示精确内容及本地检查命令，每次需重新确认。下载失败可继续编辑。窄屏依次排布。

接入前先验证手机、平板及桌面原型。测试非法字符、端口、错配和缺失文件、过时的核对结果。核验实际离线包和登录后入口。在独立 Linux 虚拟机上验证两类进程管理器及其真实 TLS 代理、重启与持久化、错误 Host 或 Origin、服务停机及实例被占时的启动失败。
