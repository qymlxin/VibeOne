# VibeOne · 企业试点交接包

[English](README.md)

打开文件前，请通过可信渠道确认发送方、预期的 Git 提交号和 `SHA256SUMS` 自身的摘要。进入交接目录，在 Linux 使用 `sha256sum -c SHA256SUMS`，在 macOS 使用 `shasum -a 256 -c SHA256SUMS`。遇到不一致先停止。摘要不含数字签名。

## 离线体验

用桌面浏览器打开 `preview.html`。交互使用样例数据，原型操作不会写入企业实例。`contracts/` 包含 OpenAPI 和 JSON Schema。`manifest.json` 记录版本及可选镜像。`sbom/` 提供六份基于锁文件的构建前 CycloneDX 依赖清单，可能包含其他平台可选包。对外分发前请另行核对第三方使用条件、检查构建后的镜像。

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

核对输出的镜像 ID 和平台与 `manifest.json` 一致，继续使用同一个终端。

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
