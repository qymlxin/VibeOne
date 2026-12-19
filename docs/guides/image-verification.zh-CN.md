# 核验导入后的服务镜像

[English](image-verification.md)

本检查适用于含有 `service.tar` 的 VibeOne 私有交付包，请从独立可信的 0.3.1 源码或核验附件取得 `scripts/verify_release_image.py`。工具也支持对原 0.2.0 ARM64 试用包及 0.3.0 双架构归档进行历史核对。清单匹配不能解除暂停分发的决定。

## 导入前

1. 发行方与接收方通过可认证的独立渠道确认版本、完整 Git 提交、下载压缩包的 SHA-256、包内 `SHA256SUMS` 文件本身的 SHA-256、目标平台和核验程序的提交号或摘要。两份文件的摘要用途不同。压缩包旁的校验文件仅供核对两者是否一致。

2. 核验下载文件，在新的私有目录展开，用可信工具核验整包。按现场要求核验发行签名。操作说明见可信源码的 `docs/guides/pilot.zh-CN.md`。交付目录保持只读，禁止其他人改写。核验结果另存。

3. 使用独立 Bash 终端、POSIX 环境的 Python 3.9 或更新版本以及已批准的本地 Docker 引擎。核对引擎地址和目标平台。安装期间需独占该标签。执行下列命令前用独立取得的值和绝对路径设置变量。

```bash
set -euo pipefail
umask 077
: "${KIT:?unpacked package directory}"
: "${CHECKER:?absolute path to verified verify_release_image.py}"
: "${APPROVED_COMMIT:?approved 40-character revision}"
: "${INDEPENDENT_DIGEST:?approved SHA-256 of SHA256SUMS}"
: "${PLATFORM:?linux/amd64 or linux/arm64}"
verify_service_image() {
  python3 -I "$CHECKER" --dir "$KIT" --revision "$APPROVED_COMMIT" \
    --sha256 "$INDEPENDENT_DIGEST" --platform "$PLATFORM" "$@"
}
archive_result=$(verify_service_image)
printf '%s\n' "$archive_result"
VIBEONE_IMAGE=$(printf '%s\n' "$archive_result" | python3 -I -c \
  'import json,sys; print(json.load(sys.stdin)["tag"])')
export VIBEONE_IMAGE
```

确认 `scope` 为 `archive`，将 `tag`、`platform` 和 `revision` 与获批版本比对。命令只读取 `SHA256SUMS`、`manifest.json` 与 `service.tar`，原地核验所选 OCI 镜像、Docker 保存的元数据和各层文件系统的内容及次序。工具不检查交付包的其余文件，不认证签发人，也不调用 Docker 或访问网络。

## 导入一次，运行前复核

在已批准的空目标上导入一次。标签已存在时先停下并核实归属。如需复查之前获批的导入结果，保留原镜像并跳过本段。

```bash
existing=$(docker image ls --quiet --no-trunc "$VIBEONE_IMAGE")
test -z "$existing" || { printf '%s\n' 'Tag already exists' >&2; exit 1; }
docker image load --input "$KIT/service.tar"
```

在安装使用的同一引擎执行下列检查。完整检查结果可能包含内部配置，请直接经管道传给工具。只留存工具输出的摘要。

```bash
docker image inspect "$VIBEONE_IMAGE" | verify_service_image --inspect-stdin
```

要求命令退出码为零且 `scope` 为 `archive-and-inspection`。记录提交、平台、标签、`releaseId`、`loadedId`、`chain`、层数、引擎版本、工具摘要和时间。标签、引擎上下文或存储可能发生变化时，在运行前重验。接下来沿用已核验安装说明，跳过已完成的导入步骤。实例变量、权限和备份检查仍需保留。

## 判断镜像 ID 差异

同一份开放容器倡议（OCI）镜像可以有平台索引、镜像清单和配置文件，各自拥有独立的摘要。实验中经典 Docker 26 存储返回配置 ID，Docker 29 的 containerd 存储对 0.2.0 返回索引，对 0.3.0 返回镜像清单。两个 ID 都必须属于同一条已核验的引用链。还须核对完整标签、平台、版本、Git 提交、运行用户 `1000:1000` 及按顺序排列的全部解压层摘要。

退出码非零、平台不符、引用链无法核实、签发人异常或检查结果不唯一时，暂停启动，保留现有服务。请发行方根据简化的错误类别和批准的摘要排查。禁止修改交付清单或仅凭标签相同放行。

本工具适配 VibeOne 的 Docker 归档格式，限一份可运行的 Linux AMD64 或 ARM64 镜像、SHA-256 描述符和原始或 gzip 文件层。`service.tar` 上限 2 GiB，展开后的文件层合计上限 4 GiB，每份元数据上限 4 MiB。附加证明的真实性、漏洞扫描、主机与 Docker 引擎的可信程度以及检查后的变化须另行核实。
