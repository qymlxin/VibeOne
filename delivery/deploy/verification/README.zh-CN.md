# VibeOne 0.3.1 · 离线核验附件

[English](README.md)

本附件适用于 Linux AMD64 与 ARM64 私有部署包。0.3.0 镜像已由修订版取代。附件含核验源码和隔离演练报告，不含客户签收、签名密钥、服务镜像或 JavaScript 运行时。发行包与附件均未签名。取得所需批准后才能开始安装。

## 1. 打开文件前确认可信来源

通过独立于下载通道且可认证的渠道核实发行方与附件压缩包的完整摘要。先核对附件压缩包再展开。在解出的附件根目录，Linux 执行 `sha256sum -c SHA256SUMS`，macOS 执行 `shasum -a 256 -c SHA256SUMS`。文件缺少或不符时停止。禁止运行尚未核验的工具。下文命令均从附件根目录执行。

同样独立取得目标架构对应的批准提交和两个摘要，与 `docs/guides/release-0.3-verification.zh-CN.md` 比对。表格是演练记录，实际接收仍须从发行审批方独立取得期望值。若现场策略要求发行签名，请先取得签名并按下文复核。

## 2. 接收安装压缩包

请使用安装了 Python 3.9 或更高版本的私有 POSIX 主机、非 root 账号和独立 Bash 终端，预留足够解包空间。`ARCHIVE` 填尚未打开的 `.tar.gz` 绝对路径，`RECEIVING_DIR` 填两个包以外已存在的私有本机目录。其他四个变量取自独立批准记录。摘要和提交均为无前缀小写十六进制。核验期间禁止改写归档。

```bash
set -euo pipefail
umask 077
: "${ARCHIVE:?path to the installation tar.gz}"
: "${RECEIVING_DIR:?existing private directory}"
: "${FULL_COMMIT:?40-character release revision}"
: "${PLATFORM:?linux/amd64 or linux/arm64}"
: "${DOWNLOAD_DIGEST:?SHA-256 of the compressed kit}"
: "${LIST_DIGEST:?SHA-256 of SHA256SUMS}"
receipt=$(python3 -I scripts/receive_release.py \
  --archive "$ARCHIVE" --parent "$RECEIVING_DIR" \
  --revision "$FULL_COMMIT" --platform "$PLATFORM" \
  --download-sha256 "$DOWNLOAD_DIGEST" --sha256 "$LIST_DIGEST")
printf '%s\n' "$receipt"
new_dir=$(printf '%s\n' "$receipt" | python3 -I -c \
  'import json,sys; print(json.load(sys.stdin)["directory"])')
KIT="$RECEIVING_DIR/$new_dir"
test -d "$KIT"
```

要求退出码为零、已核对文件数为 22，并确认镜像、提交和架构与批准值相符。成功时创建一个新的 `vibeone-*` 目录，不改写其他目录。接收工具核对下载摘要、文件摘要、压缩包结构和镜像引用链，不执行归档内容、不调用 Docker、不访问网络。仅使用成功核验的输出。强制中止可能留下不完整的私有目录，应将其隔离并重新接收。

接收工具适用于单个 gzip 压缩的 USTAR 格式 v3 交付包，压缩包最大 1 GiB，普通文件内容合计上限 3 GiB。拒绝链接、重复条目、陌生路径和额外元数据记录。它不会导入 Docker 镜像或解开内部源码归档。`signature: not-checked` 表示尚未核验签发人。

## 3. 先复核交付包，再检查导入的镜像

在受信的 Node.js 22.18 或以上版本核验机上检查发行结构、服务组件清单及验收记录，无需运行 npm 安装。没有 Node 的安装主机可以继续断网。将未改动的私有目录转交核验机，沿用相同的批准值，`KIT` 改为核验机上的绝对路径。

```bash
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom
```

如需验证 `SHA256SUMS` 的 OpenSSH 发行签名，追加发行方的 `--signature FILE --signer ID --allowed-signers FILE` 及适用的 `--revoked-keys FILE`。使用独立信任文件与 `vibeone-release` 命名空间。核对成功提示及退出码。摘要核对不能代替签名核验。

运行服务前请按 `docs/guides/image-verification.zh-CN.md` 操作。`CHECKER` 填可信附件的 `scripts/verify_release_image.py` 绝对路径，`APPROVED_COMMIT` 取 `FULL_COMMIT` 的值，`INDEPENDENT_DIGEST` 取 `LIST_DIGEST` 的值。在实际运行的同一 Docker 引擎上核对镜像。随后按已核验的安装包说明继续，跳过已完成的导入步骤。交付目录须保持只读。

## 4. 复核实际交接

已核验的 `install.html` 包含 16 项验收检查。完整记录下载到包外的私有存储。核验机按授权复核情况设置 `RECORD`、`SITE`、`RECORD_DIGEST` 和 `AGREED_EXCLUSIONS`。全部必验时排除项填 `none`。否则用英文逗号列出完全一致的约定代号。记录摘要覆盖整个未经编辑的 JSON，含换行符。

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions "$AGREED_EXCLUSIONS"
```

若客户要求独立验收签名，另行追加 `--record-signature FILE --record-signer ID --record-allowed-signers FILE` 和适用的 `--record-revoked-keys FILE`，使用 `vibeone-acceptance` 命名空间。需核验的发行签名参数保留在同一命令中，两项结果分别检查。批准流程见已核验源码包中的 `VibeOne/docs/guides/offline-acceptance.zh-CN.md`。核验附件不会自动批准上线。
