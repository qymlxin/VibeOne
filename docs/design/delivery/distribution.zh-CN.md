# 随交付物提供第三方组件记录

[English](distribution.md) · [简体中文](distribution.zh-CN.md) · [企业交付](company.zh-CN.md)

## 客户审核要核对什么

保留六份基于 [npm 锁文件](https://docs.npmjs.com/cli/v10/commands/npm-sbom/)的工作区清单。清单描述依赖解析结果，可能含可选平台。客户另需核对浏览器收到的依赖声明及服务镜像的软件物料清单（SBOM）。三者分开验收。

## 浏览器交付物

通过 [Vite 许可报告](https://vite.dev/config/build-options.html#build-license)核对页面脚本。实测报告漏掉两款可变字体，需从产物的原始资源路径补全。在 `index.html` 同级输出 `THIRD_PARTY_NOTICES.json`。两个单文件页面分别按 [esbuild 产物元数据](https://esbuild.github.io/api/#metafile)选取有贡献的依赖，保留安装包内的声明正文，作为不可执行的 JSON 数据块嵌入各文件。运行时不新增依赖请求、遥测或页面控件。保留原有内容安全策略、品牌及交互。

发现有贡献的依赖缺少可读声明正文时中止构建。核对[字体声明](https://openfontlicense.org/open-font-license-official-text/)、React 与图标署名、去重、内嵌标记转义及各页面依赖隔离。使用 Chromium 验证离线操作，以新访客身份获取部署后的 JSON。

## 可选的镜像归档清单

分发人员选择 `--with-image --image-sbom` 时，在镜像保存完成后由 [Syft](https://github.com/anchore/syft) 仅读取[本机 Docker 归档](https://oss.anchore.com/docs/guides/sbom/scan-targets/)。关闭更新查询与远程补充数据。扫描过程不拉取或启动镜像。在 `io.vibeone.release.v3` 内加入 `sbom/service.cdx.json`，格式为 [CycloneDX JSON](https://oss.anchore.com/docs/guides/sbom/formats/)。绑定归档 SHA-256、预期镜像 ID、架构和源码提交。检查系统包和应用包，服务端排除编码引擎，保留扫描器版本。

核验无需扫描器。采购方可用 `--image-sbom` 强制要求交付清单，缺失或错配应拒绝，并用独立渠道提供的摘要核验。保持旧格式的严格文件集合，支持不含镜像的交付。验证断网扫描、调换清单及两种 Linux 架构。扫描结果不能证明覆盖完整、无漏洞或已获转售许可。审批仍由各部署责任人完成，不修改项目授权。
