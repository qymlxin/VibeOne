# 在 Linux 主机上运行私有工作台

[English](host-install.md) · [设计](../design/delivery/host-install.zh-CN.md) · [实例](install.zh-CN.md) · [安装文件](installer.zh-CN.md) · [备份](operations.zh-CN.md) · [业务应用发布](runtimes.zh-CN.md)

准备独立 Linux 主机、同机 TLS 入口和本地存储。只选一种进程管理方式。下文以主机实例 `shop`、项目 `SHOP`、私有测试域名 `desk.corp.test` 以及回环端口 `4599` 为例。请统一换成实际值。网页服务不持有编码凭据，需要时独立部署[执行器](worker-service.zh-CN.md)。

## 准备经过核验的服务构建

从已核验的交付包新解压一份源码。构建目录不得混入凭据、实例配置、数据库或个人工具。在与目标主机相同架构的 Linux 上，使用普通构建账号、Node.js 22.18 或更高版本、npm 10 和已核准的仓库或缓存。在运行中的安装目录以外执行以下操作，先构建网页，再仅保留网页服务的运行依赖。

```sh
npm ci -w @vibeone/server -w @vibeone/web -w @vibeone/plugin-sdk --include-workspace-root --ignore-scripts
npm run build
npm ci -w @vibeone/server --omit=dev --ignore-scripts
test -f apps/web/dist/index.html
node --version
```

按实例指南在单独的私有目录生成并检查企业实例。准备独立普通用户及同名组 `vo-shop`，不开放交互登录。使用主机管理工具配置下表路径。禁止服务修改程序、配置、进程管理文件或凭据。

| 路径 | 准备内容 |
| --- | --- |
| `/opt/vibeone-shop/current` | 经核准的应用目录，保留 `apps/web/dist`、服务端 `node_modules`、工作区、契约与脚本。管理员持有，服务账号只读。单独保留旧版本。 |
| `/var/lib/vibeone-shop` | 管理员持有，属组 `vo-shop`，目录权限 `0750`。放入核验过的 `project.json` 和 `secrets` 子目录。仅服务组需要读取权限，例如文件 `0640`、目录 `0750`。 |
| `/var/lib/vibeone-shop/data` | 本机专用目录，归 `vo-shop` 所有，权限 `0700`。仅首次初始化，升级保留。 |
| `/var/lib/vo-shop-pm` | 仅 PM2 需要。服务账号的私有家目录，权限 `0700`。按敏感资料保护守护进程文件、日志与保存的环境。 |

以服务账号检查源码及实例可读性。使用管理员控制的 `/usr/local/bin/node`（`local`）或 `/usr/bin/node`（`system`），以下示例使用前者。先核查端口是否已被占用。

```sh
cd /opt/vibeone-shop/current
sudo -u vo-shop env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
  --experimental-strip-types scripts/instance.ts check --dir /var/lib/vibeone-shop
ss -ltn '( sport = :4599 )'
```

## 核对所选文件

回到私有构建区内已信任的源码目录，生成时使用不存在的目标目录。也可将已核验安装页下载的文件放入 `./handoff`，仅运行 `check`。参数须来自独立核准的部署信息。命令逐字节比对所选文件，不执行文件内容，也不检查无关文件、安装后路径权限、DNS、证书或实际进程。

```sh
npm run host:install -- prepare --dir ./handoff --name shop --hostname desk.corp.test \
  --port 4599 --service systemd --node local
npm run host:install -- check --dir ./handoff --name shop --hostname desk.corp.test \
  --port 4599 --service systemd --node local
```

若需要同机 [HTTPS 站点](host-proxy.zh-CN.md)，在**两条命令**末尾均添加 `--proxy nginx` 或 `--proxy traefik`。指定后才核对入口文件。另行准备对应的监听器和证书。

若使用 PM2，将两处 `--service systemd` 都换成 `--service pm2`。妥善保管文件，启用前逐项审阅。主机实例名称与项目成员权限相互独立。

## 方式一 · systemd

系统服务仅需写入 `data` 和私有临时文件。以管理员身份将已复核的单元安装至 `/etc/systemd/system/vibeone-shop.service`，权限 `0644`。`verify` 在目标主机检查单元语法。先试运行，再决定是否设置开机启动。

```sh
systemd-analyze verify ./handoff/vibeone-shop.service
sudo systemctl daemon-reload
sudo systemctl start vibeone-shop.service
systemctl is-active vibeone-shop.service
curl --fail --silent --show-error http://127.0.0.1:4599/readyz
```

使用 `sudo systemctl stop vibeone-shop.service` 停止，核对 `systemctl is-active` 及端口。若达到重启上限，先核实受控日志、修复原因，再运行 `sudo systemctl reset-failed vibeone-shop.service`。

## 方式二 · PM2

将已批准的 PM2 安装在管理员控制的目录中。将 `vibeone-shop.pm2.json` 放在 `/opt/vibeone-shop/vibeone-shop.pm2.json`，允许 `vo-shop` 读取，仅管理员可写。从守护进程首次启动开始使用独立 PM2 主目录和最少的环境变量。按实际安装位置修改以下函数中的可执行文件路径。

```sh
manage_vibeone_shop() {
  sudo -u vo-shop env -i HOME=/var/lib/vo-shop-pm PM2_HOME=/var/lib/vo-shop-pm/.pm2 \
    PATH=/usr/local/bin:/usr/bin:/bin /opt/vo-manager/node_modules/.bin/pm2 "$@"
}
manage_vibeone_shop start /opt/vibeone-shop/vibeone-shop.pm2.json
manage_vibeone_shop pid vibeone-shop
curl --fail --silent --show-error http://127.0.0.1:4599/readyz
```

始终保持单一 fork 进程。禁用管理员共享进程管理器、文件监视、扩容和滚动重载。执行 `manage_vibeone_shop stop vibeone-shop` 并确认停机。更换配置时，用 `manage_vibeone_shop delete vibeone-shop` 仅移除已停止的应用记录，再按已审阅的 JSON 启动。启动策略另行审批，核实系统启动时将恢复的进程清单。

## 核验连续性与回退

服务启动需要时间。检查 `/readyz` 返回 200，确认仅有一个回环监听器，再核验实际 HTTPS 站点并用已授权身份登录。在可丢弃的实例中建立测试需求，停机再启动后核对编号和内容。检查文件与日志权限，禁止其他主机直连后端。

切换进程管理器或版本前，暂停用户和后台工作，停止服务并确认没有其他自启策略，制作经过核验的备份，单独保存配置与凭据副本。先在隔离副本上验证新构建。若已迁移，回退需在隔离环境还原经核验的升级前副本，核对之后的写入再切换。禁止使用旧程序访问已迁移的线上库。

在 Debian 13 ARM64、Node.js 22.22、systemd 257、PM2 7.1.4 上，已用专用账户运行生成的单元与进程配置。第二个写进程被拒绝，`SHOP-1` 在两次重启及进程管理器切换后仍可读取，站点名、请求来源和登录 Cookie 检查通过。交付时需在客户主机复测。

## 每次配置变更后复核权限

停止选定的服务，维护期间关闭自动重启并做好已验证的备份。先完成 `connections`、`identity` 或 `projects` 的离线变更或回退。私有写入会重置部分文件权限。保持停机，直到实际服务账号执行 `instance.ts check` 成功。

仅用于上面的固定 Linux 目录结构。程序及其依赖必须由 root 持有，其他账号不可写。主组不得有其他用户，需要可信本机文件系统，无额外 ACL、挂载和并发编辑。实例和凭据目录须为 `root:vo-shop`、`0750`，`data` 为 `vo-shop:vo-shop`、`0700`。`secrets` 只存 root 持有、名称符合大写引用规则的凭据文件。私有文件使用 `0600` 或 `0400`，已有的组读仅允许服务专属组。不要以 root 执行包管理器脚本。

审阅首份计划，核对现用凭据数、拟授予读取的文件数（含 `project.json`）和撤权数。`prepareLease` 表示空锁文件缺失或属主、权限需要恢复。确认后在 `read` 处粘贴计划中的 `approval` 摘要，否则按 Ctrl+C 取消。

```sh
cd /opt/vibeone-shop/current
review_vibeone_shop_access() {
  sudo env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
    --experimental-strip-types scripts/host-access.ts "$@" --name shop
}
review_vibeone_shop_access plan
read -r approved_access
review_vibeone_shop_access apply --confirm "$approved_access"
review_vibeone_shop_access plan
sudo -u vo-shop env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
  --experimental-strip-types scripts/instance.ts check --dir /var/lib/vibeone-shop
```

复查应显示授权和撤权均为零、`prepareLease` 为 false，账号检查通过。工具保留属主原有写权限，仅开放在用文件，停用的凭据撤销组读并保留。锁由服务身份持有。中断时保持停机，排除故障并重新审阅计划。重启后复查就绪状态、一条已知记录及本次改动的接入。上游旧密钥另行盘点和撤销。
