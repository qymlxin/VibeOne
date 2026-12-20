# VibeOne 0.3.1 · 组件声明核对

[English](distribution-review.md) · [发行验证](release-0.3-verification.zh-CN.md) · [AMD64 报告](../../deploy/verification/0.3.1-declarations-amd64.json) · [ARM64 报告](../../deploy/verification/0.3.1-declarations-arm64.json)

**分发仍待核准。** 两份报告将包元数据中的缺项定位到具体组件。发行负责人需按实际交付方式核实代码、依赖、运行时、声明文件和客户协议。字段为空不等于没有随附文件，标识符存在也不能单独证明已经获准。授权结论保存在发行方自己的受控记录中。

## 复核方法

使用 `7a8072c` 的已核验工具工作区或另行批准的后续版本、Node 22.18 以上和已核对的只读安装目录。按[交接说明](pilot.zh-CN.md)独立取得批准值。`INDEPENDENT_DIGEST` 填 `SHA256SUMS` 文件本身的 SHA-256。按约定另行核对签发人身份与签名。报告放在交付目录和应用工作区以外的新文件。

```sh
(
  set -euC
  umask 077
  node --experimental-strip-types scripts/review-declarations.ts \
    --dir "$KIT" --platform "$PLATFORM" --revision "$APPROVED_COMMIT" \
    --sha256 "$INDEPENDENT_DIGEST" > "$REVIEW_FILE"
)
```

仅在退出码为零时使用输出。工具复核 v3 交付包与七份文档的摘要，逐份汇总顶层 `components` 数组。每条待核记录均带从零开始的数组下标，可返回指定清单及实际包文件核对。不联网、不解析外部引用、不解释条款。遇到不支持的嵌套结构或格式错误的声明时失败。`signature` 固定为 `not-checked`，`rights` 固定为 `not-assessed`。

## 两种架构的实测字段

下表数字在 AMD64 和 ARM64 一致。`service` 对应构建后的镜像扫描，其余为依赖清单，可能包含构建工具与其他平台可选包。各行独立计数。含自由名称一栏包括同时具有标识符和另一条自由名称声明的组件。两边均无表达式项。AMD64 和 ARM64 镜像分别另含 3156 和 3155 条文件记录，表格不含文件项和文档元数据根节点。

| 清单 | 非文件组件 | 字段缺失 | 含自由名称 | 仅含标识符 |
| --- | ---: | ---: | ---: | ---: |
| server | 147 | 1 | 0 | 146 |
| web | 134 | 1 | 0 | 133 |
| runner | 114 | 10 | 0 | 104 |
| deployer | 2 | 1 | 0 | 1 |
| plugin-sdk | 1 | 0 | 0 | 1 |
| prototype | 58 | 0 | 0 | 58 |
| service | 257 | 6 | 66 | 185 |

## 待核对内容

1. 产品提交 `9e6d190` 的根目录没有 `LICENSE`、`NOTICE` 或 `COPYING` 文件。私有插件 SDK 在自己的 `package.json` 声明 MIT。请分别确认整套产品、历史代码、品牌和扩展 SDK 的授权范围，按确切版本保存结论与获批分发文件。

2. 镜像清单有 6 项缺少声明。按下标定位 `@vibeone/server`、`benchmarks`、`node`、`transport`、`vibeone` 和 `debian`。结合父包及镜像文件检查 [Node 22.24.0 发行文件](https://github.com/nodejs/node/blob/v22.24.0/LICENSE)、Debian 软件包和另 66 个含自由名称的组件。浏览器资产另附 `THIRD_PARTY_NOTICES.json`，覆盖参与该构建的 102 个包。浏览器声明范围不能推及其他交付部分。

3. 执行器清单中缺少声明的 10 项为执行器自身、Claude Agent SDK 0.3.353 及 8 个平台变体。本机安装的 SDK 在 `package.json` 指向 README，包内另含 `LICENSE.md`。请结合[提供方说明](https://code.claude.com/docs/en/legal-and-compliance)核对所选平台文件。另行核实 [Codex SDK](https://developers.openai.com/codex/sdk/) 与随附文件。这些编码工具独立于服务镜像。账号授权、费用及[实际 SDK 验收](sdk-acceptance.zh-CN.md)仍需单独确认。

4. 将批准的声明文件、来源或供应商记录、审核人、日期与例外事项保存到安装目录以外。镜像、平台、SDK 或交付方式变化时重新审核。此表未覆盖全部历史源码文件，安全审查另行进行。
