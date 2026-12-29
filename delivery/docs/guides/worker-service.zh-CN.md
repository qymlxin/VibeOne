# 用 systemd 管理独立编码执行器

[English](worker-service.md) · [引擎验收](sdk-acceptance.zh-CN.md) · [工作流程](workflow.zh-CN.md) · [设计](../design/delivery/worker-service.zh-CN.md)

每项目一台可信的专用 Linux 主机，系统管理器应支持 `LoadCredential` 和 `%d` 凭据目录。在 Debian 13 ARM64、systemd 257、Node 22.22、Git 2.47 上实测。请在目标系统复核单元文件。禁止挂载 VibeOne 数据库、主机控制套接字、个人文件或发布凭据。独立限制出站网络。仓库不得含凭据与不受信任的初始化脚本。同一执行器账号的进程仍可能读取自己的文件和凭据。

## 提供和核对参数

管理员在 **AI 执行 → 执行器接入** 选择本机获准使用的官方 SDK，选择 **Linux 服务** 后下载当前接入文件并独立核验。下例为 `SHOP`、只读 Codex 和全新目录。实际项目编号与 HTTPS 来源从可信部署记录单独取得。在与服务端同一版本的已核验 VibeOne 源码根目录，以非特权构建用户安装锁定依赖。

```sh
npm ci --workspace=@vibeone/runner --omit=dev --include=optional --ignore-scripts
export VIBEONE_PROJECT=SHOP
export VIBEONE_ORIGIN=https://delivery.example.com
npm run worker:systemd -- --from "$HOME"/SHOP.worker.json \
  --project "$VIBEONE_PROJECT" --origin "$VIBEONE_ORIGIN" \
  --engines codex --access read-only --dir "$HOME"/SHOP-worker-units
```

引擎限定 `codex`、`claude`、`codex,claude`。仅已获编辑授权的项目选用 `--access workspace-write`。默认 Node 路径 `/usr/local/bin/node`，使用 `--system-node` 选择 `/usr/bin/node`。所选位置应为可信且受支持的 Node 22.18 或以上版本。`--share-diff` 显式启用过滤后的差异预览。`--private-ca` 将 `/etc/vibeone-worker/platform-ca.pem` 加入平台客户端信任的证书机构，不改变厂商地址。不得关闭 TLS 校验。

生成器写入三个服务单元与 `worker.json`。逐一核对单元、标准化方案、输出的 `planSha256` 和主机独立参数。私有目录内不含密钥。出错或不符请停止，不安装不完整的文件或混用不同版本。

## 在隔离主机安装

创建无登录能力的 `vibeone-worker` 系统账号和同名组，不授予管理权限。使用空主目录，该账号不得承担其他业务。以下布局适用于全新主机，既有主机需先与负责人确认变更。

| 路径 | 准备方式 |
| --- | --- |
| `/opt/vibeone-worker` | 经核验的执行器与锁定依赖。由管理员持有，服务账号可读，凭据另存。 |
| `/srv/vibeone-repository` | 干净可信的本地 Git 源仓库，HEAD 已提交，不内嵌凭据。Git 持有者为服务账号，服务内只读。 |
| `/var/lib/vibeone-worker` | 服务账号持有的私有持久目录，权限 0700。重启升级时保留检出。 |
| `/etc/vibeone-worker` | root 持有，属组 `vibeone-worker`，权限 0750。选用私有证书机构时，安装可供服务读取的获批 PEM 证书集。 |
| `/etc/vibeone-worker/secrets` | root 持有，权限 0700。按选项放入权限 0600 的普通文件 `runner`（项目执行器令牌），以及选定引擎对应的 API 密钥文件 `codex` 或 `claude`，或二者。一份一个值。 |

从核对后的输出目录成套安装。检查每条验证警告，解决缺失或不生效的配置后再启动。系统级覆盖项应纳入变更管理。

```sh
sudo install -o root -g vibeone-worker -m 0640 worker.json /etc/vibeone-worker/
sudo install -o root -g root -m 0644 vibeone-worker-check.service \
  vibeone-worker-probe.service vibeone-worker.service /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/vibeone-worker-check.service \
  /etc/systemd/system/vibeone-worker-probe.service /etc/systemd/system/vibeone-worker.service
sudo systemctl daemon-reload
```

## 轮询前验收

离线检出使用独立网络命名空间。预期 `localCheckout` 为 `verified`。第二次检查退出码为零且 `platform` 为 `verified` 表示项目授权策略核对通过。两项检查均不联系厂商、不领取任务。

```sh
sudo systemctl start vibeone-worker-check.service
sudo journalctl -u vibeone-worker-check.service -n 10 --no-pager
sudo systemctl start vibeone-worker-probe.service
sudo journalctl -u vibeone-worker-probe.service -n 10 --no-pager
```

**正式执行器可能立即领取排队任务并产生费用。** 获批后再次核对队列、厂商额度、网络边界与仓库。只启动正式单元，检查新心跳。对团队开放前使用另行获批的只读合成任务试跑。厂商核验见 [SDK 验收](sdk-acceptance.zh-CN.md)。

```sh
sudo systemctl start vibeone-worker.service
sudo systemctl status vibeone-worker.service
```

服务不自动重启，初始没有开机启动。仅在另行批准无人值守运行后启用开机启动。变更或轮换时先停止新增任务，等待在途工作结束。运行 `sudo systemctl stop vibeone-worker.service`，核对租约、保留工作区、按企业流程更新凭据。策略或文件变化时成套重新生成，重做两项检查。回退时停止轮询，恢复上一版获批程序、单元及配套方案，重新加载 systemd 并按当前权限复核。不得恢复已撤销密钥。

隔离演练覆盖三个服务、HTTPS 连接临时 VibeOne、空队列、策略冲突、方案变更、缺失凭据、恢复和正常停机。没有执行 SDK 任务。客户凭据、厂商连接和计费执行仍需另行验收。
