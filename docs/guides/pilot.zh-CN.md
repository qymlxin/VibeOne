# 制作企业私有交付包

[English](pilot.md) · [交接设计](../design/delivery/pilot.zh-CN.md) · [企业安装](install.zh-CN.md) · [部署运维](operations.zh-CN.md)

## 复核 GitHub Actions 构建

在 [Delivery workspace](../../.github/workflows/ci.yml) 运行页检查触发事件、提交号及所有任务的结果。拉取请求通常测试预合并提交。核对分支提交本身时，请选择推送触发的运行。登录 GitHub 后可在七天内下载产物。名称以 `VibeOne-source`、`VibeOne-linux-amd64` 或 `VibeOne-linux-arm64` 开头，结尾为完整提交号和运行尝试编号。

源码 ZIP 直接包含预览、安装向导与源码交接文件。两种 Linux ZIP 各自包含 gzip 归档与校验文件。解开 ZIP 后，用任务摘要中的归档指纹核对 gzip，再使用单列的校验清单指纹复核。每个任务会重新下载自己上传的文件并执行校验。失败的运行可能残留部分产物。仅使用全部成功的运行进行评审。

制品未经签发，具有仓库读取权限的人员可见。禁止加入私有信息。面向客户交付时，需另行取得审批和可信摘要。试点报告中的摘要只适用于当时的原始文件。

## 在可信机器上制作

在已审阅的 Git 检出里运行。准备 macOS 或 Linux、Git、tar、Node.js 22.18 或以上版本及 npm 10 或 11。在仓库根目录执行以下命令，选择父目录已存在的新目录。准备阶段在临时解包目录内安装服务端和原型依赖，禁用依赖生命周期脚本。使用可信的包仓库或已有缓存。无需真实公司配置。

```sh
npm ci
npm run check
npm run verify:integrations
npm run release:pack -- --dir ../VibeOne-release
npm run release:verify -- --dir ../VibeOne-release
```

归档固定到一个提交。已跟踪改动、意外链接、常见凭据文件名和已有目标目录会中止操作。未跟踪改动忽略。源码包包含产品源码、示例、测试、现行文档、项目记忆和原型源文件。交付前仍要人工审查完整内容。个人工具、旧工单目录和历史桌面文档保留在 Git 仓库中。

## 可选的 Linux 服务镜像

若接收方有匹配架构的 Docker 环境，可以在独立构建机上改用下列命令。命令使用当前 Docker 上下文，可能下载构建依赖，保留本地标签 `vibeone:<版本>-<提交号前12位>`。已有同名标签会阻止构建。重复构建同一版本请使用新的独立构建环境。命令不会推送。

```sh
npm run release:pack -- --dir ../VibeOne-with-image --with-image
npm run release:verify -- --dir ../VibeOne-with-image
```

`service.tar` 包含网页和 API。镜像排除了编码执行器与具备部署权限的接收端。按[镜像核验指南](image-verification.zh-CN.md)核对归档、操作系统、架构、提交号及全部文件层。随包的 Compose 步骤在独立目录初始化一个管理员。完整团队模板和独立评审配置见安装指南。

## 核验与接收

独立核验后，按[现场验收](offline-acceptance.zh-CN.md)逐一记录各实例的检查结果，再针对获批构建复核导出的记录。

- 核验摘要后在离线浏览器打开 `install.html`，本机生成 Compose 环境文件、Helm 参数或 [Linux 服务与入口文件](host-install.zh-CN.md)。有 Playwright 浏览器时，可在受信任的源码目录运行 `npm run verify:installer -- ../VibeOne-release/install.html` 演练下载。另存到交接目录以外，不填写任何凭据值。
- 核对 `manifest.json` 与已批准提交。`VibeOne.tar.gz` 解压到 `VibeOne/`。先离线打开 `preview.html`，再用测试实例核验实际服务和代表性的业务流程。`contracts/` 中的四份文档描述公共接口、项目配置、公司安装模板及项目命令。

- `sbom/` 的六份 CycloneDX 软件物料清单由 [npm sbom](https://docs.npmjs.com/cli/v10/commands/npm-sbom/) 在构建前按工作区生成。排除了开发依赖和系统软件，可能包含其他平台的可选二进制包。时间戳和清单序列号每次变化。源码提交相同也不能保证镜像逐字节一致。

- 独立核验 `SHA256SUMS`，通过可信渠道核对来源。外发前审阅许可和实际运行镜像。打包不代签名、不发布、不携带客户凭据，也不授予再分发许可。请按企业自己的流程移交已核验文件。企业专属模板及凭据单独保管。接收方按包内双语 `README` 操作。发现差异时重新获取交接包，请勿覆盖清单绕过核验。

## 按客户主机架构分别打包

如需明确指定 Linux 架构，在能构建该架构的机器使用 [Buildx](https://docs.docker.com/reference/cli/docker/buildx/build/)。指定目标时，镜像标签会追加 `-amd64` 或 `-arm64`。每次都在同一批准提交的干净检出中执行。留意命令错误和目录不完整情况。将打印出的每个平台的指纹分别存放在独立可信记录中。

```sh
npm run release:pack -- --with-image --platform linux/amd64 --dir ../VibeOne-amd64
npm run release:pack -- --with-image --platform linux/arm64 --dir ../VibeOne-arm64
```

接收时使用可信的核验程序和独立取得的**完整**批准提交号、`SHA256SUMS` 文件本身的 SHA-256。下面两个变量使用独立渠道取得的小写十六进制值。选择预期架构，纯源码交接省略 `--platform`。导入前再核验一遍，按[镜像核验指南](image-verification.zh-CN.md)检查导入后的镜像 ID、Linux 架构及所选 OCI 引用链。

```sh
npm run release:verify -- --dir ../VibeOne-amd64 --platform linux/amd64 \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST"
```

`io.vibeone.release.v2` 和 `io.vibeone.release.v3` 均附带空白[验收单](../../deploy/pilot/ACCEPTANCE.zh-CN.md)，填写前请另存。镜像包还带有通过 Docker 本地管理的 `manage.sh`，按包内 README 在已核验目录中操作。保留 `pilot:pack` 和 `pilot:verify` 命令别名，校验仍按原清单支持 `io.vibeone.pilot.v1` 和 `io.vibeone.release.v1`。旧包不含新增工具。另见[交付设计](../design/delivery/distribution.zh-CN.md)。

## 无需 Node 的排障

使用已核验的镜像并参照[主机管理说明](../../deploy/pilot/README.zh-CN.md)，网页服务未启动也可采集或核验[诊断报告](support.zh-CN.md)。`support collect` 只读挂载实例，在传递目录新建文件。`support verify` 只挂只读传递目录。两项操作均拒绝 `--online`。

## 核对本次构建实际交付内容

部署后的网页在 `/THIRD_PARTY_NOTICES.json` 提供静态声明。两个 HTML 单文件各自在 `third-party-notices` JSON 元素内保留本页的声明。请与源码及服务依赖一同核对。

客户要求核对构建后的镜像时，在隔离构建机的 `PATH` 中安装已验证的 [Syft](https://github.com/anchore/syft/releases/tag/v1.58.0) 可执行文件。已测试 1.58.0。每个目标架构分别执行下列命令，替换架构、目录和独立摘要。该步骤与上面的普通镜像构建二选一，避免重复使用镜像标签。

```sh
npm run release:pack -- --with-image --image-sbom --platform linux/amd64 \
  --dir ../VibeOne-amd64
npm run release:verify -- --dir ../VibeOne-amd64 --image-sbom --platform linux/amd64 \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST"
```

构建时扫描本地 `service.tar`。v3 将 `sbom/service.cdx.json` 纳入校验。扫描失败时请先核对构建机上留下的确切标签，再到干净环境重试。该操作不会发布交付包。接收端在加载前核对归档字节、元数据、系统包架构及部分应用组件，不调用 Syft 或 Docker。独立批准的提交号和摘要应放在包外。

打包时省略参数即保持 v2 文件范围。核验命令总会校验 v3 报告，增加 `--image-sbom` 还会拒绝旧版本。报告中含文件记录，统计软件包时按组件类型筛选。网页、所选 SDK 安装、部署主机、漏洞报告及分发授权仍需分别审阅。

## 可选的离线清单签名

交付包默认没有分发方签名。发行方可采用自己的 [OpenSSH 签发流程](https://man.openbsd.org/ssh-keygen)。先核对已审阅的构建和摘要。所有签名材料及独立签名文件放在交付目录以外。以下步骤仅由授权签发主机使用已批准的专用密钥执行，签名输出请选择新路径。

```sh
(
  set -euC
  umask 077
  ssh-keygen -Y sign -n vibeone-release -f "$SIGNING_KEY" \
    < ../VibeOne-amd64/SHA256SUMS > ../VibeOne-amd64.sig
)
```

接收端使用独立可信的核验代码和支持 `-Y verify` 的 `/usr/bin/ssh-keygen`。由本方信任管理员通过独立渠道提供身份及可信签发人文件。策略行可采用 `distribution@example.org namespaces="vibeone-release" ssh-ed25519 PUBLIC_KEY_BASE64`，替换为认可的身份和真实公钥。未经核实，不采信交付包或发送方提供的信任配置。另行维护密钥轮换与吊销。

```sh
npm run release:verify -- --dir ../VibeOne-amd64 --platform linux/amd64 --image-sbom \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST" \
  --signature ../VibeOne-amd64.sig --signer "$APPROVED_SIGNER" \
  --allowed-signers "$ALLOWED_SIGNERS" --revoked-keys "$REVOKED_KEYS"
```

使用普通文件。可选吊销文件支持每行一个已吊销公钥，或 OpenSSH 密钥吊销列表。若本地策略未配置吊销文件，省略 `--revoked-keys` 及其值。早期格式省略 `--image-sbom`，无镜像时去掉平台参数。约定需签名时，必须同时确认退出码为零并出现 `Verified OpenSSH signature`。`No distributor signature checked` 表示本次没核验签名。旧版本也可能持有有效签名，请独立固定获批提交。

## 制作独立核验附件

发行方可为两份 0.3.1 安装包制作同一个独立核验附件。使用可信本地 Git 克隆、POSIX 环境和 Python 3.9 或以上版本。分别核准两个 40 位完整提交号，`APPROVED_COMMIT` 对应制作服务镜像的产品源码，`TOOLS_COMMIT` 提供接收程序、获批制品记录、报告与说明。从已审查工具版本的干净工作区运行制作程序，在仓库外新建私有输出目录。本机应事先备齐两个提交及所需文件。

```sh
(
  set -eu
  umask 077
  : "${APPROVED_COMMIT:?approved product revision}"
  : "${TOOLS_COMMIT:?approved verifier revision}"
  : "${OUTPUT:?new directory outside the checkout}"
  test "$(git rev-parse HEAD)" = "$TOOLS_COMMIT"
  test -z "$(git status --porcelain)"
  mkdir "$OUTPUT"
  python3 -I scripts/package_verification.py \
    --release "$APPROVED_COMMIT" --tools "$TOOLS_COMMIT" --parent "$OUTPUT"
)
```

程序直接从指定提交读取普通文件，将共用源码及两种架构记录与双语报告逐项核对。只新建一份归档并输出其 SHA-256，已有同名文件时拒绝覆盖。分发前用同一工具链在另一个目录重建并逐字节比对。通过独立且可认证的渠道保留批准摘要。附件不含安装包、签发密钥、Node 运行时或已安装依赖。制作成功后，安装包和附件均仍待签发。

接收方按[离线核验步骤](../../deploy/verification/README.zh-CN.md)操作，与独立批准记录比对[验证报告](release-0.3-verification.zh-CN.md)。将已核验附件、安装包及客户凭证分开存放。发行签名与验收签名分别核准。

### 已实测的 0.3.1 核验附件

下列数据标识本地制作的未签名附件。同一主机上两次独立制作的归档逐字节相同。解出的附件在 macOS 与 Debian 13 隔离网络环境中均成功接收并核对两份安装包。Python 步骤在找不到 Node 的环境执行，Node 步骤仅用内置模块。浏览器模拟交接覆盖 16 个条目，拒绝已过期或已撤销的验收人、错误环境和另一架构的记录。仍待客户授权与生产签收。

```text
VibeOne-0.3.1-verification.tar.gz
bytes            39090
download SHA-256 7c004c94056b30b573cc8cadd397ee7d08f0b0368fd2d4d6b4be8561418dc0bf
APPROVED_COMMIT  9e6d190a280d79cc30179e3733d76f4d839d325b
TOOLS_COMMIT     1787b39958df7a5342b31c2aa4afed23b294059f
```
