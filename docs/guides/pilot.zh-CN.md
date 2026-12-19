# 制作企业私有交付包

[English](pilot.md) · [交接设计](../design/delivery/pilot.zh-CN.md) · [企业安装](install.zh-CN.md) · [部署运维](operations.zh-CN.md)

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

`service.tar` 包含网页和 API。镜像排除了编码执行器与具备部署权限的接收端。核对 `manifest.json` 中的镜像标识、系统、架构和提交号与本地镜像一致。随包的 Compose 步骤在独立目录初始化一个管理员。完整团队模板和独立评审配置见安装指南。

## 核验与接收

- 核验摘要后在离线浏览器打开 `install.html`，本机生成 Compose 环境文件或 Helm 参数文件。有 Playwright 浏览器时，可在受信任的源码目录运行 `npm run verify:installer -- ../VibeOne-release/install.html` 演练下载。另存到交接目录以外，不填写任何凭据值。
- 核对 `manifest.json` 与已批准提交。`VibeOne.tar.gz` 解压到 `VibeOne/`。先离线打开 `preview.html`，再用测试实例核验实际服务和代表性的业务流程。`contracts/` 中的四份文档描述公共接口、项目配置、公司安装模板及项目命令。

- `sbom/` 的六份 CycloneDX 软件物料清单由 [npm sbom](https://docs.npmjs.com/cli/v10/commands/npm-sbom/) 在构建前按工作区生成。排除了开发依赖和系统软件，可能包含其他平台的可选二进制包。时间戳和清单序列号每次变化。源码提交相同也不能保证镜像逐字节一致。

- 独立核验 `SHA256SUMS`，通过可信渠道核对来源。外发前审阅许可和实际运行镜像。打包不代签名、不发布、不携带客户凭据，也不授予再分发许可。请按企业自己的流程移交已核验文件。企业专属模板及凭据单独保管。接收方按包内双语 `README` 操作。发现差异时重新获取交接包，请勿覆盖清单绕过核验。

## 按客户主机架构分别打包

如需明确指定 Linux 架构，在能构建该架构的机器使用 [Buildx](https://docs.docker.com/reference/cli/docker/buildx/build/)。指定目标时，镜像标签会追加 `-amd64` 或 `-arm64`。每次都在同一批准提交的干净检出中执行。留意命令错误和目录不完整情况。将打印出的每个平台的指纹分别存放在独立可信记录中。

```sh
npm run release:pack -- --with-image --platform linux/amd64 --dir ../VibeOne-amd64
npm run release:pack -- --with-image --platform linux/arm64 --dir ../VibeOne-arm64
```

接收时使用可信的核验程序和独立取得的**完整**批准提交号、`SHA256SUMS` 文件本身的 SHA-256。下面两个变量使用独立渠道取得的小写十六进制值。选择预期架构，纯源码交接省略 `--platform`。导入前再核验一遍，对照清单检查导入后的镜像 ID 和 Linux 架构。

```sh
npm run release:verify -- --dir ../VibeOne-amd64 --platform linux/amd64 \
  --revision "$APPROVED_COMMIT" --sha256 "$INDEPENDENT_DIGEST"
```

新格式 `io.vibeone.release.v2` 附带空白[验收单](../../deploy/pilot/ACCEPTANCE.zh-CN.md)，填写前请另存。镜像包还带有通过 Docker 本地管理的 `manage.sh`，按包内 README 在已核验目录中操作。保留 `pilot:pack` 和 `pilot:verify` 命令别名，校验仍按原清单支持 `io.vibeone.pilot.v1` 和 `io.vibeone.release.v1`。旧包不含新增工具。另见[交付设计](../design/delivery/distribution.zh-CN.md)。

## 无需 Node 的排障

使用已核验的镜像并参照[主机管理说明](../../deploy/pilot/README.zh-CN.md)，网页服务未启动也可采集或核验[诊断报告](support.zh-CN.md)。`support collect` 只读挂载实例，在传递目录新建文件。`support verify` 只挂只读传递目录。两项操作均拒绝 `--online`。
