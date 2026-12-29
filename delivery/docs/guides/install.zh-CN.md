# 安装 VibeOne 工作台

[English](install.md) · [交付流程](workflow.zh-CN.md) · [接入指南](integration.zh-CN.md) · [部署与恢复](operations.zh-CN.md) · [Compose 与 Helm 向导](installer.zh-CN.md) · [Linux 主机](host-install.zh-CN.md)

若工作台直接部署在 Linux 上并使用 systemd 或 PM2，每次离线应用或回退配置后，在重新启动前[复核服务账号权限](host-install.zh-CN.md#每次配置变更后复核权限)。

## 选择启动方式

在交付模块根目录（`delivery/`）使用 Node.js 22.18 或更高版本与 npm 10。服务使用 `node:sqlite`，Node 22 可能打印实验性提示。独立编码执行器需要 Git。请勿将桌面版数据复制到服务目录。

```sh
npm ci --ignore-scripts
npm run build
```

- 体验样例时运行 `npm start -- --demo`，打开 [127.0.0.1:4317](http://127.0.0.1:4317/)，可选有数据的项目或空白实验室。演示仅监听本机，自动登录，修改保存在 `.data/demo.sqlite`。本机其他用户也能访问。凭据、任务和地址仅作演示，不能公开转发演示服务或录入私密数据。如需新数据，可用新的 `VIBEONE_DATA_DIR` 启动。

- 个人试用时运行 `npm start`，打开 [127.0.0.1:4318](http://127.0.0.1:4318/)，使用 `.data/owner.key` 内的密钥。数据库位于 `.data/delivery.sqlite`。团队试点请从下一节开始。前台进程用 Ctrl+C 停止。

## 建立企业实例

每家公司单独部署实例、数据目录与凭据，可在同一企业身份目录下建多个项目。下列命令新建一个私有目录，仅输出路径和功能统计。移除暂时不用的接入开关。

```sh
npm run instance:init -- --dir .vibeone/company --project SHOP --name Orders --owner Owner --runner --intake --alerts --metrics
npm run instance:check -- --dir .vibeone/company
npm run instance:start -- .vibeone/company
```

打开 [127.0.0.1:4318](http://127.0.0.1:4318/)，用 `.vibeone/company/secrets/VIBEONE_OWNER_KEY` 的内容以 `owner` 身份登录。请妥善保管。`instance:init` 拒绝覆盖已有目录，重启使用 `instance:start`。`data/` 保存状态，`project.json` 保存策略和密钥引用，`secrets/` 每个密钥对应一个文件。源码包不得包含实例数据，请勿通过工单传递密钥。

## 从模板建立团队试点

管理员可在[集成与插件](http://127.0.0.1:4317/#/VO/integrations)打开「新实例向导」。依次填写项目、团队、接入，核对摘要后点击「下载模板」。把下载文件放在部署机交付模块根目录（`delivery/`），按向导中的命令执行。向导只在本地生成模板，不会改动当前项目。

也可使用[示例模板](../../deploy/examples/company.setup.json)或私有副本，实际模板不要提交到 Git。示例包含六个账号、独立评审、强制原型和可选接入。逐一核对人员与地址，接入前替换或移除示例 GitHub 仓库和预发 HTTPS 地址。先执行预演，确认角色、开关和凭据文件名后，才使用新目录初始化。

```sh
npm run instance:plan -- --from deploy/examples/company.setup.json
npm run instance:init -- --from deploy/examples/company.setup.json --dir .vibeone/SHOP
npm run instance:check -- --dir .vibeone/SHOP
npm run instance:start -- .vibeone/SHOP
```

预演全程离线，输出包含名字、地址和配置，请保护终端记录。初始化在 `secrets/` 下生成独立随机值，`project.json` 中每个账号都有对应文件名。通过企业安全渠道仅向本人分发其凭据。复制模板会生成新凭据。模板使用 UTF-8 JSON，最大 64 KiB，可配置最多 32 个单角色账号。账号以小写字母开头，使用小写字母、数字和下划线，最长 32 位。只启用需要的接入。模板仅支持带一项 HTTPS 健康检查的非生产人工回执环境。受管环境和其他集成请使用[接入目录与主机核对](connections.zh-CN.md)。

## 配置团队

离线编辑生成的 `project.json`。[完整样例](../../deploy/examples/project.json)使用示例域名和占位编号，按需复制配置段。即使供应商离线，配置中引用的所有密钥也必须存在。项目编号使用 2 至 12 位大写字母和数字，以字母开头。编号是持久标识，更换项目编号会切换数据分区，不得将离职人员的用户编号重新分配。

1. 在 `users` 中增加唯一的 `id`，在 `key`（个人密钥引用）和 `subject`（OpenID Connect 的稳定 `sub`）中二选一。再在项目 `members` 中填入对应的 `id`、显示名和角色，明确授予成员资格。每个项目需要管理员。`pipeline`、`system-runner`、`system-ci`、`alertmanager`、`recovery` 及内置 `channel-*` 编号由系统保留。

2. 使用密钥管理服务，或为每个个人账号、Webhook、执行器、指标、入站凭据与出站签名分别创建随机值。至少 32 个字符且不含空白。引用名使用 3 至 100 位大写字母、数字或下划线，以字母开头。平台凭据不得与上游账号共用。为外部服务发放最小范围凭据。

```sh
(umask 077 && set -C && openssl rand -hex 32 > .vibeone/company/secrets/SHOP_REVIEWER)
```

3. 配置企业单点登录时，按实际域名注册精确回调地址 `https://delivery.example/api/oidc/callback`。填写一个支持发现的 HTTPS 签发方、机密客户端和 `client_secret_basic` 或 `client_secret_post`。按该客户端实际签发的 subject 绑定。授权码流程使用 PKCE 且须返回 ID Token。不会根据邮箱自动匹配或加入项目。先验证测试账号，再决定是否移除应急个人密钥。

4. 正式交付前开启 `separateReviews` 并确保有独立评审人。配置变更或轮换密钥后运行 `instance:check` 并重启。会话在服务内最多保留八小时，重启清除。先在非生产项目验证登录、角色权限、收件和只读检查。

## 环境变量启动方式

挂载配置时，可给 `npm start` 设置明确路径。这些路径变量和 `--instance` 不能混用。仅在每个引用都通过进程环境变量（如 `SHOP_OWNER`）或文件路径变量（如 `SHOP_OWNER_FILE`）提供时省略 `VIBEONE_SECRETS_DIR`。指定密钥挂载目录后，只从该目录按引用名读取文件。

```sh
export VIBEONE_CONFIG="$PWD/.vibeone/company/project.json"
export VIBEONE_SECRETS_DIR="$PWD/.vibeone/company/secrets"
export VIBEONE_DATA_DIR="$PWD/.vibeone/company/data"
npm run instance:check -- --config "$VIBEONE_CONFIG" --secrets "$VIBEONE_SECRETS_DIR"
npm start
```

远程部署将 `VIBEONE_ORIGIN` 设为真实 HTTPS 源，需要时包含非默认端口，不带末尾斜杠和路径。`VIBEONE_BIND` 与 `VIBEONE_PORT` 控制内部监听。由可信反向代理终止 TLS，保留外部 `Host` 和 `Origin`。参见[部署与恢复](operations.zh-CN.md) · [Compose 与 Helm 向导](installer.zh-CN.md) · [Linux 主机](host-install.zh-CN.md)。

## 邀请项目成员

私有实例中管理员打开「项目管理 → 成员与权限」，填写姓名、选择角色。核对人员身份，通过私密渠道交付单次邀请码，有效期 24 小时。成员在登录页选「使用邀请码」，领取后将个人密钥保存在密码管理器再继续。响应丢失需重发。名单和审计日志不展示凭据。

各项目可配置 `localInvitations`。无 OIDC 时默认开放，有 OIDC 时默认关闭，演示实例固定关闭。设为 `false` 期间项目邀请账号无法使用。停用和重置会永久撤销旧凭据。仅配置内管理员可以管理邀请，不能邀请管理员。每项目最多记录 500 个邀请账号，含已停用账号，编号不可变。配置账号和企业身份在部署端或身份源管理。严格要求职责分离时建议使用个人企业身份并由独立身份管理员负责。

改权后需要重新登录。停用和重置同时撤销旧邀请码与个人密钥。历史归属保留，需交接未完成工作并检查已启动的 AI 操作。恢复数据快照后，配置管理员需为项目邀请账号重发邀请码。[设计与验证](../design/delivery/directory.zh-CN.md)。

## 为同一家公司增设项目

依次选择「集成与插件 → 新实例向导 → 已有实例增设项目」。设置新项目编号、团队、评审规则与可选服务。在最后一步仅勾选已核实的实例账号，可沿用企业单点登录映射。角色只在新项目生效。未勾选的账号将生成新的本地登录密钥。项目邀请产生的账号不能跨项目沿用。向导不会读取其他项目的身份。对照企业身份目录逐项核对，修改设置会清空勾选。

下载项目模板并通过受控途径送到部署机。在实际实例目录试算。原有项目均保留自己的策略。处理所有冲突，备份实例并停止服务，创建前再执行一次试算。核对授权列表，将示例确认值替换为本次核对的完整摘要。

```sh
D=.vibeone/company
F=./vibeone-SHOP.project.json
npm run -s projects -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s projects -- add --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

按[重启与核对步骤](connections.zh-CN.md)操作。确认沿用身份可以看到新项目及对应角色，新建身份无法访问其他项目。新账号凭据文件名由主机试算给出。保护 `project-history/` 下的私有记录。它只表示尝试过增设，需检查已安装配置才能确认结果。存储中已有记录的项目编号不得重新分配。只有确认新项目未产生业务数据时，才从增设前的备份恢复配置。

## 项目交接前的自检

以项目管理员打开「集成与插件 → 交付自检」，也可用现有成员凭据访问 `GET /api/projects/{project}/readiness`。该检查只读，不主动访问厂商或基础设施。`/healthz` 和 `/readyz` 保持独立。演示报告固定含 `demo: true`。下载的报告包含项目编号、采集时间和全部 18 项检查，不受筛选影响。限制报告在项目内流转。

优先处理「阻塞」。替换保留的示例域名，确认能安排未参与交付的独立评审人。CI 要求核对执行器目录树时，保持授权的可写执行器在线。对结果不明的下发、近期失败或未知的探测，先与运维核实再操作。「待验证」需补充配置或近期观察。「未启用」标识可选能力。「已核对」仅表示所列的本地事实成立。

「示例地址」统计当前项目的接入目标，以及实例共享的工作台入口和已配置的企业登录签发方。若出现阻塞，先核对[企业整理服务](intake-drafts.zh-CN.md)和其他[项目接入](connections.zh-CN.md)，再检查工作台地址和部署主机私有 `project.json` 中的 `oidc.issuer`。每个配置目标单独计数，包括共用主机的服务。报告不显示具体地址。核准并应用变更后刷新自检，另行验证登录和投递。

渠道、整理草稿、已结束的执行和构建证据覆盖最近七天。构建最多抽查 12 条，与当前策略比对。历史记录可能来自之前的连接或账号，变更后需重新联调。[定时巡检](operations.zh-CN.md)和手动检查分别判断，发布所需的手动探测十分钟后过期。下载前刷新，并单独留存真实业务验收和恢复记录。详见[自检设计](../design/delivery/readiness.zh-CN.md)。

## 将已有账号切换到企业登录

在「成员与权限」下载当前项目的企业登录方案。在企业 OpenID Connect（OIDC）身份源登记精确的 HTTPS 回调地址。为每个实例账号核对该签发方和客户端对应的稳定标识 `sub`。不要按邮箱或显示名推断，项目邀请账号无法转换。切换期间保留已验证可用的本地管理员与主机访问权限。共享账号的变动影响它参与的全部项目。

首次接入在部署主机准备两个属于操作人的独立文件（0600）。`subjects` 中每行写一条 `账号编号=sub`，`client` 中仅写一行客户端密钥。两者放在仓库外。只检查已核准的签发方地址。发现检查只验证声明的兼容性，不会登录。退出码 2 表示能力声明不兼容。核对每个受影响角色、邀请策略和 `localAdminRemains`，备份实例并停服。重新试算，复核后代入本次完整的 `approval`。

```sh
npm run identity -- check --from TEAM.identity.json
npm run identity -- plan --dir /srv/team --from TEAM.identity.json --subjects /private/subjects --client-secret /private/client
npm run identity -- apply --dir /srv/team --from TEAM.identity.json --subjects /private/subjects --client-secret /private/client --confirm REVIEWED_DIGEST
npm run identity -- check --dir /srv/team
```

追加绑定只传 `--subjects`，轮换只传 `--client-secret`。恢复所选账号的独立新密钥时省略这两个参数。禁止直接替换绑定。最后一个绑定解除后会移除身份源。原有项目角色与邀请策略保留。保护 `identity-history/`，核实安装版本，重启后用第二个浏览器验证登录、项目范围与撤销结果。私下交接新密钥，并按企业策略处理不再使用的旧凭据文件。

[隔离演练](../design/delivery/identity-setup.zh-CN.md)已在 Debian 13 ARM64、Node 22.22、Chromium 156 和 Dex 2.46.1 上通过。使用可丢弃的 Linux 测试主机，以可访问 Docker 的非 root 账号操作。安装 OpenSSL、带 bcrypt 的 Python 3 和 Chromium（可通过 `VIBEONE_CHROMIUM` 指定路径）。执行 `npm ci`、`npm run build`，拉取下方固定镜像后运行演练。使用主机网络，服务只监听回环地址，验证临时口令、经过签名确认的身份、真实浏览器登录和重启后会话撤销。未连接客户身份系统。

```sh
docker pull ghcr.io/dexidp/dex@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab
npm run verify:identity
```
