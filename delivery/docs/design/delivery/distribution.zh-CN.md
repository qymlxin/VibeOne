# 企业发行与离线管理

企业主机只安装 Docker 和 Compose 就应能够初始化和维护实例，无需再安装宿主 Node。保留旧版快照与试点包验证。参考 [Docker 多平台构建](https://docs.docker.com/build/building/multi-platform/)、[Buildx 目标选择](https://docs.docker.com/reference/cli/docker/buildx/build/)、[Docker 镜像导出](https://docs.docker.com/reference/cli/docker/image/save/)、[OCI 标记](https://github.com/opencontainers/image-spec/blob/main/annotations.md)和 [Node 官方镜像](https://github.com/nodejs/docker-node)。不改变产品页面。

在服务镜像中按白名单打包管理脚本，沿用服务依赖。离线操作无需编码执行器、模型密钥、部署接收器、评审凭据、套接字挂载或安装包管理工具。辅助脚本只运行指定管理命令，使用当前非 root 身份、只读容器、默认断网，明确指定独立的实例与交接目录。服务生命周期仍由原部署负责人控制。替换单文件挂载的配置后必须重建服务容器。需要停服的操作仍使用原独占锁。

每个 Linux 平台（`linux/arm64` 或 `linux/amd64`）从同一 Git 提交制作独立交接目录，使用各自本地镜像标签。在构建主机生成通用网页产物，为目标平台安装运行依赖。保存前后核对版本、提交、平台及镜像身份。不推送、不替换现有标签。目标目录必须全新，使用限长清单和严格交付文件白名单。验证时支持核对独立留存的提交号及校验文件指纹。附双语上手、客户验收记录和离线管理脚本。兼容 v1 试点包验证。

在隔离主机测试原生及可用的模拟架构。核实断网配置、启动与授权写入、运行中禁止离线变更、备份与恢复、替换容器后的数据，以及镜像中无编码 SDK。区分原生实测与模拟验证。不能替代客户网络、主机架构、厂商凭据、授权、签名或独立验收。

## 随交付物提供第三方组件记录

### 客户审核要核对什么

保留六份基于 [npm 锁文件](https://docs.npmjs.com/cli/v10/commands/npm-sbom/)的工作区清单。清单描述依赖解析结果，可能含可选平台。客户另需核对浏览器收到的依赖声明及服务镜像的软件物料清单（SBOM）。三者分开验收。

### 浏览器交付物

通过 [Vite 许可报告](https://vite.dev/config/build-options.html#build-license)核对页面脚本。实测报告漏掉两款可变字体，需从产物的原始资源路径补全。在 `index.html` 同级输出 `THIRD_PARTY_NOTICES.json`。两个单文件页面分别按 [esbuild 产物元数据](https://esbuild.github.io/api/#metafile)选取有贡献的依赖，保留安装包内的声明正文，作为不可执行的 JSON 数据块嵌入各文件。运行时不新增依赖请求、遥测或页面控件。保留原有内容安全策略、品牌及交互。

发现有贡献的依赖缺少可读声明正文时中止构建。核对[字体声明](https://openfontlicense.org/open-font-license-official-text/)、React 与图标署名、去重、内嵌标记转义及各页面依赖隔离。使用 Chromium 验证离线操作，以新访客身份获取部署后的 JSON。

### 可选的镜像归档清单

分发人员选择 `--with-image --image-sbom` 时，在镜像保存完成后由 [Syft](https://github.com/anchore/syft) 仅读取[本机 Docker 归档](https://oss.anchore.com/docs/guides/sbom/scan-targets/)。关闭更新查询与远程补充数据。扫描过程不拉取或启动镜像。在 `io.vibeone.release.v3` 内加入 `sbom/service.cdx.json`，格式为 [CycloneDX JSON](https://oss.anchore.com/docs/guides/sbom/formats/)。绑定归档 SHA-256、预期镜像 ID、架构和源码提交。检查系统包和应用包，服务端排除编码引擎，保留扫描器版本。

核验无需扫描器。采购方可用 `--image-sbom` 强制要求交付清单，缺失或错配应拒绝，并用独立渠道提供的摘要核验。保持旧格式的严格文件集合，支持不含镜像的交付。验证断网扫描、调换清单及两种 Linux 架构。扫描结果不能证明覆盖完整、无漏洞或已获转售许可。审批仍由各部署责任人完成，不修改项目授权。

## 可选的分发方离线签名核验

使用 [OpenSSH 独立签名协议](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig)及 [Git](https://git-scm.com/docs/git-config#Documentation/git-config.txt-gpgsshallowedSignersFile) 也支持的[可信签发人文件](https://man.openbsd.org/ssh-keygen)。由正式授权的分发人员在 `vibeone-release` 命名空间用 `ssh-keygen -Y sign` 对 `SHA256SUMS` 原始字节签名。密钥、签名、信任策略与吊销记录均放在包外。VibeOne 进程、服务器、模型和代发服务均不接收私钥。

`release:verify` 同时接收外部 `--signature`、确切的 `--signer` 和独立提供的 `--allowed-signers`。可加 `--revoked-keys`。对同一份限长的校验文件内容调用 `-Y verify`，固定命名空间并指定身份，再对应包内所有文件。参数不全、文件异常、身份不受信任、已吊销或签名错误时拒绝，不输出传入内容。独立提交号、架构、摘要及清单仍按要求同时核对。

原有未签名包保留原核验流程。命令明确显示是否核验过签名。签名无法证明版本新旧、构建环境来源、发行审批或可信时间。只用临时本地密钥测试，覆盖错误命名空间、清单改动、身份错配与显式吊销。产品页面不变。

## 标识 0.3.0 发行版

每种 Linux 架构的镜像与源码均从同一份已审阅提交构建。仓库根包、六个产品包和对应的 [npm 锁文件条目](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json)使用同一产品版本，并核对导出 OpenAPI 的元信息。服务和恢复 [Helm Chart](https://helm.sh/docs/topics/charts/) 各自保留独立的包版本与应用版本。本次两个 Chart 都发布 0.3.0，发行测试按产品版本校验带引号的应用版本。每种架构分别核对归档和镜像仓库身份。

沿用原插件事件名称和载荷版本。保留 0.2.0 历史样例用于兼容验证，从原始交付包演练数据库升级。客户侧 SDK、渠道、存储、许可、支持与签名要求分开记录。源码核验与本机演练结果不能代表客户验收。

## 让常用验证器可导入公共契约

独立 Draft 2020-12 校验拒绝了验收文本和监控标签中导出的 Unicode 属性转义。参考 [JSON Schema 互操作建议](https://json-schema.org/understanding-json-schema/reference/regular_expressions)和 [Zod JSON Schema 元数据](https://zod.dev/json-schema)。共享运行时校验保留不可见字符、孤立代理码和标签字符范围等严格规则。导出通用结构校验及运行时补充规则说明。Prometheus 标签长度仍按码点计算，涵盖增补平面字母。校验独立命令文件、内嵌 OpenAPI 副本及安装和项目配置。存量数据、字段结构及 UI 均不变。

## 跨 Docker 存储核对同一镜像

原 ARM64 0.2.0 交付包记录平台索引 ID。同一份归档在经典 Docker 26 存储上导入后显示所选配置 ID。[Moby 的 containerd 检查实现](https://github.com/moby/moby/blob/master/daemon/containerd/image_inspect.go)返回目标摘要。[OCI 布局](https://github.com/opencontainers/image-spec/blob/main/image-layout.md)、[镜像清单](https://github.com/opencontainers/image-spec/blob/main/manifest.md)和[配置规范](https://github.com/opencontainers/image-spec/blob/main/config.md)定义了索引、清单、配置、压缩描述符和解压后文件层的关系。仅凭标签或版本相同无法解释 ID 差异。

为现有 0.2.0 和 0.3.0 交付包补充独立可选的 Python 标准库核验工具，保留原包字节。清单摘要、完整源码提交及 Linux 平台须独立提供。工具补充整包和发行方核对。加载前直接检查归档，不解包，只选择一个可运行清单并逐层验证顺序与内容。附带来源证明既不可作为运行平台，也不代表已核实发行签名。

加载后可从管道读取刚执行的 [Docker inspect](https://docs.docker.com/reference/cli/docker/image/inspect/) 结果。两个 ID 都必须属于同一条已核验链。再核对本地标签、发行标签、非特权用户、系统、架构和全部文件层顺序。重复项、链接、平台不唯一、指纹不符、漂移和证据不足均须拒绝，错误不暴露输入内容。工具不改引擎、不执行命令、不下载、不读客户业务数据或密钥。验证配置和索引两类存储、误匹配、篡改及旧镜像真实导入和升级。

## 0.3.1 服务镜像不携带开发用包管理工具

0.3.0 的应用锁文件检查通过。另行检查两份归档镜像时发现 12 个不同的公共包名命中公告，位置全部在 `/usr/local/lib/node_modules/npm/`。检查用公开包名和版本查询 [npm 公告服务](https://docs.npmjs.com/cli/v10/commands/npm-audit/#bulk-advisory-endpoint)，再比对受影响版本范围和清单路径。命中公告无法说明服务中存在可利用路径。暂停将这两份镜像用于生产分发，保留原始字节用于比对。

参考 [Node 镜像建议](https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md)、[官方 Node Bookworm 构建](https://github.com/nodejs/docker-node/blob/main/22/bookworm-slim/Dockerfile)和 [Docker 多阶段构建](https://docs.docker.com/build/building/multi-stage/)。构建依赖仍使用锁定摘要的 Node 平台索引。最终阶段从锁定摘要的 [Debian Bookworm slim](https://hub.docker.com/_/debian) 平台索引开始。逐架构核对与官方 Node 镜像的基础层相同。仅明确复制 Node 二进制文件与兼容入口，重新建立非特权 node 账号和数据目录，保留启动参数、健康检查及管理脚本。避免把已删除 npm 目录的下层文件带入归档。

使用独立的 0.3.1 提交构建两种架构。数据库结构、接口、离线验收格式及网页交互保持兼容。新增核验参数按需使用，安装页不变。逐层检查归档与最终可见文件系统，确认未携带开发包管理工具、编码 SDK 或凭据。核对最终清单，复测依赖、管理、安装、升级和恢复，使用独立的本地制品文件名。旧包的 SHA-256、批准状态和验收记录不能套用到重建制品。

## 在未安装 Node 的主机上接收压缩交付包

正式交付制品与核验程序要通过独立信任渠道取得。Linux 管理员应能在安装 npm 或启动 Docker 前确认传输、清单和镜像。为 0.3.1 使用的 gzip 和 USTAR 归档另行提供仅依赖 Python 标准库的命令。保持既有交付包、服务、界面和验收格式不变。

参考 [Python tar 安全建议](https://docs.python.org/3/library/tarfile.html#hints-for-further-verification)、[私有临时目录](https://docs.python.org/3/library/tempfile.html#tempfile.mkdtemp)和[可复现归档建议](https://reproducible-builds.org/docs/archives/)。要求独立获批的压缩包 SHA-256、`SHA256SUMS` 文件 SHA-256、完整提交及 Linux 平台。限长读取单一普通文件，先比对下载摘要再建立输出。仅读取定长头部和有大小上限的正文。仅接受 v3 交付布局中确切的三个目录及 23 个普通文件。忽略属主、权限和时间元数据。拒绝其他编码、额外条目、链接、重复、意外路径或非零尾部数据。只在获准父目录下的新私有目录写入预先确定的文件名。不调用解压程序，不执行包内代码。

重建准确的 22 行校验表，在落盘副本上核对获批摘要、发行清单和 OCI 引用链。全部成功后才赋予属主执行 `manage.sh` 的权限并返回新目录名。可处理的错误应清理本次新建目录。用模拟中断、异常头部和条目、传输摘要正确但内部内容改变、相邻文件保留及两份真实制品核验。完整性、签发人策略、CycloneDX 清单内容、导入后检查与现场验收各自独立。附件包含便携接收工具、该发行版本的核验源码模块、双语说明和验证报告，不含凭据、工作机状态或第三方运行时。

### 制作独立可信的核验附件

从两个确切的本地 Git 提交制作小型 gzip 和 USTAR 归档。产品提交提供发行核验模块，另行批准的工具提交提供便携接收程序、接收方说明、实测报告和机器可读制品清单。制作前核对记录版本、两种架构、提交号与共用源码。仅纳入明确路径的普通 Git 文件。禁止导出工作区、依赖、Git 配置、私钥和安装状态。统一顺序、属主、时间与权限，同一工具链的独立构建应产生相同字节。仅新建输出，报告归档指纹，不执行签名。

接收方核对独立取得的附件摘要后才能使用工具。在 macOS 及断外网 Linux 主机的空目录测试提取的源码子集。检查目标已存在、缺少摘要、产品提交不符、交付包变化、架构不符、信任过期或撤销及仅用内置模块成功核验等情况。完整合同证据保留在客户系统。

### 分发前核对组件声明

参考 [CycloneDX 格式](https://cyclonedx.org/docs/1.6/json/)、[CycloneDX CLI](https://github.com/CycloneDX/cyclonedx-cli)、[Syft](https://github.com/anchore/syft)、[SPDX 表达式](https://spdx.github.io/spdx-spec/v2.3/SPDX-license-expressions/)和 [npm 包字段](https://docs.npmjs.com/cli/v10/configuring-npm/package-json/#license)，整理离线技术核对表。要求完整产品提交、Linux 架构和独立获批的 `SHA256SUMS` 文件摘要。先复用 v3 整包核验，再逐一有界读取七份文档，解析前再次比对内容摘要。禁止联网、执行包内代码、签发、推断许可或自动批准。

将六份依赖清单与服务镜像扫描分开。每份扁平 `components` 数组单独统计文件项，其他项区分字段缺失、含自由名称、含表达式及仅含标识符四种情况。为人工复核保留数组位置、组件身份和字段计数。不输出任意路径、引用网址、许可全文或清单属性。遇到格式错误或嵌套组件时失败，避免漏计。字段缺失无法判定实际许可状态。以样例、错误指纹、错误架构及两份真实安装包验证。页面与安装包均不变更。

## 可供代码评审下载的构建产物

通过 [GitHub 制品上传操作](https://github.com/actions/upload-artifact)保留构建结果，用[下载与摘要核验](https://github.com/actions/download-artifact)验证实际传输。[托管运行器](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)可原生构建两种 Linux 架构。按照 [Docker 的 containerd 镜像存储配置](https://docs.docker.com/build/ci/github-actions/multi-platform/)保留可复核的 OCI 内容链。

保留拉取请求、手动触发和主分支构建。需求平台分支推送时也执行，方便提交评审前复核。全程使用实际检出的完整提交号。拉取请求通常验证 GitHub 预合并提交，可能与分支推送不同。仓库令牌只读，检出后不保存凭据，固定所用操作和扫描工具。在托管机器上使用合成数据。流程不签名、不推送镜像、不创建标签、不发布 Release、不部署。

保留纯源码打包路径和已有测试。另按各原生架构生成带服务镜像和清单的 v3 包。只保留选定文件，名称包含运行尝试编号，七天后过期。仓库公开，构建产物仅供评审，尚未签发。重新下载至空目录，与上传前的摘要和预期提交比对。核对外部压缩包、内部清单、镜像内容链和架构。使用前确认所有任务均通过。页面无变更。
