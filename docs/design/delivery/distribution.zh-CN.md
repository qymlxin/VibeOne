# 企业发行与离线管理

企业主机只安装 Docker 和 Compose 就应能够初始化和维护实例，无需再安装宿主 Node。保留旧版快照与试点包验证。参考 [Docker 多平台构建](https://docs.docker.com/build/building/multi-platform/)、[Buildx 目标选择](https://docs.docker.com/reference/cli/docker/buildx/build/)、[Docker 镜像导出](https://docs.docker.com/reference/cli/docker/image/save/)、[OCI 标记](https://github.com/opencontainers/image-spec/blob/main/annotations.md)和 [Node 官方镜像](https://github.com/nodejs/docker-node)。不改变产品页面。

在服务镜像中按白名单打包管理脚本，沿用服务依赖。离线操作无需编码执行器、模型密钥、部署接收器、评审凭据、套接字挂载或安装包管理工具。辅助脚本只运行指定管理命令，使用当前非 root 身份、只读容器、默认断网，明确指定独立的实例与交接目录。服务生命周期仍由原部署负责人控制。替换单文件挂载的配置后必须重建服务容器。需要停服的操作仍使用原独占锁。

每个 Linux 平台（`linux/arm64` 或 `linux/amd64`）从同一 Git 提交制作独立交接目录，使用各自本地镜像标签。在构建主机生成通用网页产物，为目标平台安装运行依赖。保存前后核对版本、提交、平台及镜像身份。不推送、不替换现有标签。目标目录必须全新，使用限长清单和严格交付文件白名单。验证时支持核对独立留存的提交号及校验文件指纹。附双语上手、客户验收记录和离线管理脚本。兼容 v1 试点包验证。

在隔离主机测试原生及可用的模拟架构。核实断网配置、启动与授权写入、运行中禁止离线变更、备份与恢复、替换容器后的数据，以及镜像中无编码 SDK。区分原生实测与模拟验证。不能替代客户网络、主机架构、厂商凭据、授权、签名或独立验收。
