# VibeOne · 企业私有交付包

[English](README.md)

打开文件前，请通过可信渠道确认发送方、预期的 Git 提交号和 `SHA256SUMS` 自身的摘要。进入交接目录，在 Linux 使用 `sha256sum -c SHA256SUMS`，在 macOS 使用 `shasum -a 256 -c SHA256SUMS`。遇到不一致先停止。目录内不含签名。若约定独立 OpenSSH 签名，请先使用本方独立信任策略及发行指南所述的可信工具验证签名，再打开交付包。

完成核验后请查看源码包中的 `VibeOne/docs/guides/release-0.3.zh-CN.md`，了解支持的部署方式、升级检查变更与现场未结事项。

填写前先将[验收单](ACCEPTANCE.zh-CN.md)复制到已核验目录以外。与客户核实本次需验收的渠道、服务商和部署目标。

## 离线体验

用桌面浏览器打开 `preview.html`。交互使用样例数据，原型操作不会写入企业实例。`contracts/` 包含 OpenAPI 和 JSON Schema。`manifest.json` 记录版本及可选镜像。`sbom/` 提供六份基于锁文件的构建前 CycloneDX 依赖清单，可能包含其他平台可选包。对外分发前请另行核对第三方使用条件、检查构建后的镜像。

单文件页面在 `third-party-notices` JSON 元素保留声明。部署后的网页提供 `/THIRD_PARTY_NOTICES.json`。v3 镜像交付还包含对本次服务归档扫描生成的 `sbom/service.cdx.json`。按约定核对范围，使用源码内 `docs/guides/pilot.zh-CN.md` 说明的可信核验程序。

离线打开已核验的 `install.html`，准备 Docker Compose 或 Kubernetes / Helm 部署文件。涉及凭据只填对象名称。凭据、配置与下载文件另存到包外。在目标主机核对镜像和实际渲染结果后再部署。Helm Chart 位于源码归档的 `VibeOne/deploy/helm/vibeone`。按 `VibeOne/docs/guides/installer.zh-CN.md` 准备挂载并核对渲染结果。

在不使用容器的 Linux 主机上，选择「Linux 主机」。为网页服务核对 systemd 或 PM2 文件。需要专用站点时，可另选配套的 NGINX 或 Traefik 入口。按解包源码中 `VibeOne/docs/guides/host-install.zh-CN.md` 与 `VibeOne/docs/guides/host-proxy.zh-CN.md` 操作。在匹配的主机上构建，自行准备 TLS 配置。

## 现场验收

在已核验的 `install.html` 选择「现场验收」。各实例使用独立环境代号，填写由独立渠道核实的 `SHA256SUMS` 文件 SHA-256 指纹。仅填代号和内部证据编号。关闭前将完整记录下载到包外，未结清单无法续填。按 `VibeOne/docs/guides/offline-acceptance.zh-CN.md` 独立复核，逐项核实排除范围，单独签署上线决定。

## 源码启动

在没有同名 `VibeOne` 目录的新位置解包。需要 Node.js 22.18 或以上版本、npm 10，以及可访问的软件仓库或完整缓存。源码包含网页服务、执行器源码、测试与部署指南。归档排除了旧桌面文档目录和个人工具。

```sh
mkdir ../vibeone-source && tar -xzf VibeOne.tar.gz -C ../vibeone-source
cd ../vibeone-source/VibeOne
npm ci
npm run demo
```

打开[本机演示](http://127.0.0.1:4317/)。请勿公开转发或填写敏感信息。正式团队与安装模板见解包后的 `docs/guides/install.zh-CN.md`。每家企业独立部署并保存凭据。编码凭据及生产部署权限留在各自专用主机上。

## 可选离线服务镜像

仅在包含 `service.tar` 且 Linux Docker 引擎架构一致时使用。需要 Compose v2 或更高版本。在交接目录用非 root 身份打开新的终端，确保未预设 VIBEONE 变量，4318 端口和 `vibeone-shop` 项目名空闲。加载前核对 `manifest.json` 的镜像标签未被占用。主机无需 Node.js 或模型密钥。下方命令建立一个私有管理员账号，遇错会退出，请使用单独终端。

```sh
set -eu
umask 077
export VIBEONE_IMAGE='vibeone:replace-with-manifest-tag'
export VIBEONE_UID="$(id -u)" VIBEONE_GID="$(id -g)"
test "$VIBEONE_UID" != 0
mkdir ../vibeone-shop
export VIBEONE_INSTANCE="$(cd ../vibeone-shop && pwd -P)/company"
docker image load --input service.tar
docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$VIBEONE_IMAGE"
```

核对平台与镜像后再在同一终端继续操作。经典 Docker 存储可能显示配置摘要，containerd 可能显示索引或镜像清单摘要。出现无法解释的差异时暂停。使用独立可信的核验工具，按 `docs/guides/image-verification.zh-CN.md` 比对所选镜像引用链上的全部文件层和 ID。禁止仅凭标签相同放行。

```sh
docker run --rm --pull never --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user "$VIBEONE_UID:$VIBEONE_GID" \
  --mount "type=bind,src=$(dirname "$VIBEONE_INSTANCE"),dst=/install" \
  "$VIBEONE_IMAGE" node --experimental-strip-types scripts/instance.ts init \
  --project SHOP --dir /install/company
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml \
  up --detach --wait --no-build --pull never
curl --noproxy '*' -fsS http://127.0.0.1:4318/readyz
```

打开[私有工作台](http://127.0.0.1:4318/)，使用本地文件 `../vibeone-shop/company/secrets/VIBEONE_OWNER_KEY` 中的内容以 `owner` 登录。妥善保管并备份实例目录。记下上面四个导出变量，后续操作前先恢复它们。关闭时执行下方命令。重启只需再次执行 Compose `up` 和就绪检查，请勿重新初始化已有目录。

```sh
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml down
```

### 管理已安装的实例

在本目录执行 `bash manage.sh`，沿用已核验的本地 `VIBEONE_IMAGE` 与已初始化的 `VIBEONE_INSTANCE`。新建与实例分离的私有交接目录。脚本内实例为 `/company`，交接文件位于 `/transfer`。把从「接入配置」下载并已审查的 `SHOP.connections.json` 放入交接目录。单独保管生产凭据。脚本使用当前非 root 身份，默认断网运行。网页容器无法调用本脚本。

```sh
umask 077
mkdir ../vibeone-transfer
export VIBEONE_TRANSFER="$(cd ../vibeone-transfer && pwd -P)"
bash manage.sh instance check
bash manage.sh connections inventory --project SHOP
bash manage.sh connections plan --from /transfer/SHOP.connections.json
```

按解包后的 `docs/guides/connections.zh-CN.md` 准备操作人员需提供的凭据，解决问题，备份实例并暂停入口任务。变更前停止服务，重新试算，复核后代入完整确认值。重建容器以读取替换后的配置文件。开放流量前核对登录、集成和就绪状态。

```sh
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml down
bash manage.sh connections plan --from /transfer/SHOP.connections.json
bash manage.sh connections apply --from /transfer/SHOP.connections.json --confirm REVIEWED_DIGEST
bash manage.sh instance check
docker compose --env-file /dev/null -p vibeone-shop -f compose.yaml up --force-recreate --detach --wait --no-build --pull never
```

已有实例的项目及身份命令，将 `npm run projects --` 或 `npm run identity --` 分别替换为 `bash manage.sh projects` 或 `bash manage.sh identity`，省略 `--dir`。接入、项目与身份方案通过只读挂载读取交接文件。检查已核准的签发方时可主动联网运行 `bash manage.sh --online identity check`。采集审计时使用独立交接目录和 `bash manage.sh --online audit collect`。不要将无关凭据放入交接目录。参见解包后的安装、运维和审计指南。

数据库操作单独指定可写私有交接目录，预留快照、演练和迁移空间。独立核实备份来源及密钥。`snapshot backup` 自动选择已安装数据库，`verify`、`drill` 和 `restore` 仅挂载交接目录。签名和校验时分别设置 `VIBEONE_TRANSFER`，签名私钥不得随备份交接。将摘要独立保存在快照目录外。操作前替换文件名和 `SAVED_HASH`。

```sh
bash manage.sh snapshot backup --to /transfer/first --sign-key /transfer/sign.pem
bash manage.sh snapshot verify --from /transfer/first --verify-key /transfer/verify.pem --sha256 SAVED_HASH
bash manage.sh snapshot drill --from /transfer/first --verify-key /transfer/verify.pem --sha256 SAVED_HASH
```

## 离线诊断报告

仅由授权运维人员采集。在服务稳定运行或完全停止时使用，另建与实例分离的私有 `VIBEONE_TRANSFER` 目录。采集只读挂载整个公司实例，根目录存在即可排查内部缺件，全程断网。文件直接放在 `/transfer` 下。报告仅供内部使用，另行保管采集结果中的 `sha256`。

```sh
bash manage.sh support collect --to /transfer/case-1.json
```

核验时将 `EXPECTED_SHA256` 设为从可信渠道取得的原始值。只挂载只读传递目录，报告保持私有权限 `0600`。未能采集的指标应视为未知。即使仅分享部分统计，也请先阅读源码中的 `docs/guides/support.zh-CN.md`。仅凭核验无法证明作者。

```sh
bash manage.sh support verify --from /transfer/case-1.json --sha256 "$EXPECTED_SHA256"
```
