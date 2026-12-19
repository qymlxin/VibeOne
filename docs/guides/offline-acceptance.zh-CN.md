# 私有部署现场验收

[English](offline-acceptance.md) · [打包](pilot.zh-CN.md) · [验收单](../../deploy/pilot/ACCEPTANCE.zh-CN.md) · [设计](../design/delivery/offline-acceptance.zh-CN.md)

## 从已核准的交付包开始

通过独立可信渠道确认交付方、完整提交及原始 `SHA256SUMS` 文件自身的 SHA-256 摘要。打开 HTML 前，先核对解包目录及约定的独立签名。压缩包的传输摘要需另行核对。同一次提交构建出的不同批次或不同架构，清单指纹可能不同。

1. 离线打开已核验的 `install.html`，选择「现场验收」，也可使用 `#acceptance` 片段直接进入。展开「核对发行标识」，核对提交、架构和镜像 ID。页面不能读取同目录的文件，也不能证明你输入的摘要正确。`preview.html` 演练使用虚构数据和不同的文件格式。

2. 输入区分大小写的环境代号和 64 位小写十六进制清单指纹。环境、核验人、证据和跟进人都用 1 至 48 位代号，以英文字母或数字开头，还可含点、下划线或短横线。代号指向企业内的原始资料。请勿粘贴密码、日志、个人资料或模型对话。

3. 核验全部 16 项。每次选择结论并填写核验人和证据代号。阻塞还要写明原因、跟进人及 UTC 截止日，约定排除和重开都要说明原因。说明限单行 180 字。每项以最后一次记录的结论为准，重开保留原证据。时间来源为核验终端的时钟。

4. 刷新或关闭前，点击「下载完整记录」，保存到包外私有目录并确认文件落盘。页面不会自动保存。在相同环境下点「续填记录」选择未经编辑的 JSON，上限为 1 MiB 和 256 条记录。核对后再替换当前内容。保留旧副本，协调单人填写。达到上限后先归档，再创建并复核新记录。「导出未结清单」仅包含待验和阻塞事项，阻塞项附跟进人代号和期限。清单无说明、核验人或证据，不能续填。

## 独立复核实际记录

使用单独信任的本版本核验程序和 Node.js 22.18 或以上版本。按已获授权的交付资料设置 `KIT`、`FULL_COMMIT`、`LIST_DIGEST` 和 `RECORD`，将 `SHOP-PRE` 改为实际环境。示例要求带扫描清单的 AMD64 镜像，ARM64 改用 `linux/arm64`。仅源码包去掉镜像清单与平台选项。如约定签名，仍应同时设置[签名选项](pilot.zh-CN.md)。

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform linux/amd64 --image-sbom \
  --acceptance "$RECORD" --environment SHOP-PRE --require-complete
```

命令先核验交付包。安装页标识不符、串用环境、旧页面不支持、文件为符号链接或 JSON 排版被修改都会失败。验收输出只有计数。中途核验可省略 `--require-complete`，指定后有任何待验或阻塞项都会失败。约定排除需逐一复核。记录本身可编辑且无签名，须另查原始证据，将最终版本归档到客户受控系统，上线前取得明确授权。

## 核对批准的原文和约定范围

请使用独立可信的核验附件或含有下列参数的源码。原 0.3.0 安装页导出的 JSON 可以直接使用，包内原始命令行工具早于这项增强。保留下载文件的原始字节，验收记录和批准材料均放在包外。由客户复查原始证据，经另一条可信渠道确认最新完整记录的摘要和准确排除范围。

`RECORD_DIGEST` 是获批完整验收记录的 SHA-256 小写十六进制值。`LIST_DIGEST` 是 `SHA256SUMS` 文件的摘要。两者均为独立输入。核验时从待查文件临时计算期望值会失去比对作用。核验人可在批准前用 `shasum -a 256 "$RECORD"` 取得待批准的摘要。明确指定发行平台和环境。

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions none
```

`none` 要求 16 项全部通过。如果合同仅排除独立草稿服务和编码执行，将 `none` 改为 `drafts,coding`。仅填写已约定的代号，英文逗号分隔，无空格，顺序不限。空值、重复、多写、漏写、后续编辑、待验及阻塞都会阻止核验通过。变更约定或重开后需重新取得证据和批准。

`origin` · `signature` · `components` · `instance` · `identity` · `intake` · `drafts` · `delivery` · `rehearsal` · `coding` · `engineering` · `operations` · `incidents` · `continuity` · `upgrade` · `accountability`

## 核验客户的分离签名

若现场要求客户签名，请使用单独的验收授权体系及获批的签署主机。私钥不得放在应用主机或核验机。先审查完整记录及引用资料，确认摘要，再使用新文件保存签名。仅获授权的验收人可以签署。以下示例使用 [OpenSSH 签名接口](https://man.openbsd.org/ssh-keygen)。

```sh
(
  set -euC
  umask 077
  /usr/bin/ssh-keygen -Y sign -n vibeone-acceptance -f "$REVIEW_KEY" \
    < "$RECORD" > "$RECORD_SIGNATURE"
)
```

在核验机上，从客户信任管理员独立取得批准身份、允许签署人文件及撤销信息。允许签署人的一行示例为 `reviewer@example.org namespaces="vibeone-acceptance" ssh-ed25519 PUBLIC_KEY_BASE64`。请替换为已批准身份和公钥。使用包外普通文件，禁止符号链接和多重硬链接。信任策略须独立于签署人和验收文件管理。

```sh
node --experimental-strip-types scripts/pilot.ts verify \
  --dir "$KIT" --revision "$FULL_COMMIT" --sha256 "$LIST_DIGEST" \
  --platform "$PLATFORM" --image-sbom \
  --acceptance "$RECORD" --environment "$SITE" --require-complete \
  --record-sha256 "$RECORD_DIGEST" --expected-exclusions "$AGREED_EXCLUSIONS" \
  --record-signature "$RECORD_SIGNATURE" --record-signer "$REVIEWER" \
  --record-allowed-signers "$REVIEW_TRUST" --record-revoked-keys "$REVIEW_REVOCATIONS"
```

全部必验时 `AGREED_EXCLUSIONS` 填 `none`。现场没有撤销文件时，整组省略 `--record-revoked-keys` 及其值。否则须提供当前 OpenSSH 撤销列表或已撤销公钥文件。要求退出码为零并出现 `Verified OpenSSH acceptance signature`。如果还要核验发行签名，在同一条命令中另行提供 `vibeone-release` 对应的 `--signature`、`--signer`、`--allowed-signers` 和适用的 `--revoked-keys` 参数。分别确认两项结果。验收人是否查阅原始证据、是否为最新批准记录、是否获准上线，仍需独立核实。
