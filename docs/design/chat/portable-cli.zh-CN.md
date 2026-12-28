# 从终端连接个人和服务端 Host

[English](portable-cli.md) · [App 源码检查](portable-author.zh-CN.md) · [客户端设置](cli.zh-CN.md) · [Host v1](host-v1.zh-CN.md) · [工作台操作](operations.zh-CN.md) · [旧版命令](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/cli/src/main.rs)

## 终端设计

可选 Rust 客户端保持独立。通过 [vibeone-local serve](local-host.zh-CN.md) 在前台运行个人 Host。终端不会拉起守护进程、连接模型服务、读取供应商凭证或运行 App 代码。Host 在请求时核对项目角色、队列容量、幂等、执行隔离与权限。仅由原发起人在主客户端核对界面或[前台终端](portable-decisions.zh-CN.md)逐项处理审批。

读取时处理控制字符、方向格式和换行，避免终端被内容控制。按编号选择对象，名称只供核对。下方大写占位符须由操作者替换。

```text
$ vibeone-chat status VO
host=local  project=VO  role=admin
agents=2  sessions=1  queued=2  active=0
$ vibeone-chat list VO
@steward  管家  codex
@AGENT  Tester  claude
SESSION  Check  [steward,AGENT]  turns=2  queued=2  pinned paused
$ vibeone-chat queue VO SESSION
1  FIRST  #1  steward  locked  "Draft"
2  SECOND  #2  AGENT    locked  "Draft"
```

`status` 可查看已连接的 Host 和项目数。`history PROJECT SESSION [BEFORE]` 或 `attach PROJECT SESSION [AGENT]` 展示轮次、步骤、用量、失败状态及可用的指派信息。交互附着时选定成员并具备写权限才能主动输入 `/send 消息`、`/cancel TURN`、`/pause` 或 `/resume`。`/retry` 只重试当前尚未确认的请求。`/quit` 退出。`plugins list` 查阅已发布的公开 App 目录和申请权限。运维人员可[离线验签并发布目录](portable-apps.zh-CN.md)，核对和启停仍由各客户端独立管理。终端不会向静态资源发送用户凭证或下载可执行插件包。

## 命令

命令后填写项目编号。用逗号分隔列表并保持顺序。当前顺序取自 `list` 或 `queue`。普通 Host 写命令先把请求 UUID 打印到标准错误，成功后把受影响对象编号写入标准输出。[工具审批](portable-decisions.zh-CN.md)使用单独的前台确认和重试流程。结果不明时，把 `--retry REQUEST_UUID` 放在命令前，原样重试相同命令及输入。不会自动重试，冲突时重新核对。旧版 Host 可能拒绝新增命令和资源。原有请求格式保持不变，多人操作不能拆成多次发送来模拟原子提交。

| 命令 | 作用及保护 |
| --- | --- |
| `team list`、`team PROJECT PRESET ENGINE[,ENGINE]` | 离线列出[内置团队模板](teams.zh-CN.md)，或预览一个新群聊及其有序新成员。仅管理员可预览并通过 `--apply --confirm DIGEST` 提交。不会发送消息。 |
| `rename PROJECT SESSION TITLE`、`pin`、`unpin`、`archive`、`restore` | 后四个开关仅需 `PROJECT SESSION`。归档要求会话空闲。 |
| `members PROJECT SESSION CURRENT NEW` | 按原顺序核对成员列表，每组 1 至 8 名不同成员。Host 保护已有历史。 |
| `reset PROJECT SESSION --forget-context` | 显式清除空闲会话的 SDK 绑定，保留消息历史。 |
| `agent-new PROJECT ENGINE NAME`、`agent-edit PROJECT AGENT NAME` | 管理员从标准输入提供角色说明，创建时选择 `codex` 或 `claude`。 |
| `agent-remove PROJECT AGENT --confirm-remove` | 管理员可移除无引用且未受保护的角色。 |
| `pause PROJECT SESSION`、`resume PROJECT SESSION` | 暂停等待任务或恢复符合条件的工作。恢复可能产生费用。 |
| `cancel PROJECT TURN`、`clear PROJECT SESSION TURN_COUNT` | 取消单轮或核对历史总轮数后清空等待任务。不会删除历史。 |
| `dispatch PROJECT SESSION AGENTS [low\|medium\|high]` | 从标准输入读取一段文本，向 1 至 8 名成员原子指派。每名成员可能单独计费。图片通过预览界面发送。 |
| `queue PROJECT SESSION`、`order PROJECT SESSION CURRENT NEW` | 展示实际执行顺序或重排相同的全量等待编号。不会改变执行中的租约。 |
| `revise PROJECT TURN` | 从标准输入接收仅含精确原文 `previous` 和新正文 `text` 的 JSON 对象。只可调整本人的可编辑、单人等待任务。 |
| `library PROJECT [OFFSET]`、`document PROJECT DOCUMENT [OFFSET]` | 在个人 Host 从偏移量零开始分页阅读[私人导入资料](portable-library.zh-CN.md)。历史名称未经核验，不会生成上下文、提示词或任务。 |

### 核对等待队列

先读取队列。第一列为执行位置，第二列为轮次编号。带引号的正文为精确 JSON 字符串，保留转义符。修改标为 `editable` 的一行时，把该字符串复制到私人 `change.json` 的 `previous`，新正文写入 `text`。避免通过命令参数传递正文。修改全量等待顺序之前重新查看队列。

```json
{"previous":"Draft\n","text":"Include the migration steps.\n"}
```

```sh
vibeone-chat queue VO "$SESSION"
vibeone-chat revise VO "$TURN" < change.json
vibeone-chat queue VO "$SESSION"
vibeone-chat order VO "$SESSION" "$FIRST,$SECOND" "$SECOND,$FIRST"
```

## 个人项目

只有本机私人目录模式的 Host 会在 `/v1/me` 给唯一管理员 `owner` 返回 `personalProjects: true`。其他 Host 保持原有 `projects` 和 `list` 行为。通过 `/v1/personal/projects` 核对项目编号、归档状态、名称和版本。列表不含固定项目 `VO`。变更时使用核对过的原版本，版本不符或项目忙碌时归档会发生冲突。每次成功修改后重新获取版本。CLI 不打开项目节点密钥。

```text
vibeone-chat personal list
vibeone-chat personal create "发布评审"
vibeone-chat personal rename PROJECT REVISION "发布检查"
vibeone-chat personal archive PROJECT REVISION
vibeone-chat personal restore PROJECT REVISION
```

名称长度为 1 至 120 个 Unicode 字符，不能含首尾空白或终端控制符。每次写入在相同路径提交一个带请求 UUID 的操作。新项目编号为 `P` 加 32 位小写十六进制字符。只可使用原请求编号重试完全相同的操作。已用包含可选指派表的临时库验证区分大小写的编号、所有者和版本核对、过期请求及归档状态切换。

## 传输与核对

默认[数字回环连接](cli.zh-CN.md)只使用 `CHAT_KEY_FILE`。使用服务器时取消该变量。设置 `CHAT_ORIGIN` 为精确的小写 HTTPS 来源，例如 `https://chat.example.org`。将 `CHAT_SERVER_FILE` 设为私有目录内仅本人可读写的 JSON 文件绝对路径，目录权限 0700，文件权限 0600。为此服务器另行配置 VibeOne 个人用户密钥。文件远离仓库、静态站点、日志和命令历史。禁止使用 Agent 凭证、执行节点密钥或本机个人密钥。

```json
{"origin":"https://chat.example.org","key":"REPLACE_WITH_A_SERVER_USER_KEY"}
```

配置内来源必须和环境一致。拒绝 URL 内嵌凭证、路径、查询串、片段、零端口、重定向、混用本地与服务端设置或链接密钥文件。通过 [tokio-rustls](https://docs.rs/tokio-rustls/latest/tokio_rustls/) 完成[证书与主机名校验](https://docs.rs/rustls/latest/rustls/client/struct.ClientConfig.html)，再使用 [Hyper HTTP/1](https://hyper.rs/guides/1/client/basic/)。默认采用 [Mozilla 信任根](https://docs.rs/webpki-roots/latest/webpki_roots/)。同文件可选的 `caPem` 字符串可提供一张私有 CA 的 PEM 证书，替代此配置的公共信任根。始终校验主机名。拒绝明文回退和环境代理，限制请求时间和响应体积。

## 验证

实现前，使用没有执行节点的临时个人 Host 验证创建、核对成员、置顶、暂停和一次性指派给两名成员。过期的清空请求返回冲突。取消一轮并清空另一轮，再重置、归档、恢复和继续后，历史仍保留两轮取消状态。覆盖消息大小、角色拒绝、陈旧顺序、非法编辑、重试、输出转义、私人资料、目录隔离和无指派信息的旧历史。使用合成凭证和临时本机证书检查 HTTPS 成功、错误来源、未知颁发者、主机名不匹配及拒绝重定向。运行 `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`。

## 定位项目历史消息

使用 `vibeone-chat lookup PROJECT [BEFORE_UUID] < query.txt` 进行[历史原文检索](lookup.zh-CN.md)。直接使用终端时，在启动命令后输入一行。查询词不能放进进程参数、环境变量或 URL，请妥善保管可选的输入文件和结果片段。只使用当前主用户的项目权限，观察者也可以读取。客户端把去掉首尾空白的查询词放进 JSON POST 请求正文，不带写操作的幂等编号。不缓存、不记录、不单独回显关键词，匹配片段中可能出现该词。

```text
$ vibeone-chat lookup VO
Search project messages
SESSION_UUID  #21  1700000000000  text  检查
    │ …核对发布说明…
    vibeone-chat history VO SESSION_UUID 22
Scanned 20 turns
Continue before TURN_UUID
```

每次操作最多连续查找八个空窗口，命中或到末尾即停。继续查找时再次输入原查询词，附上结果末尾的轮次游标。存在游标的空窗口不能表示没有匹配。建议的历史命令使用排他的上界，正好包含所选轮次。中和控制字符和方向标记。输入过大、结果来源未知、标识无效、计数矛盾、游标重复或片段与查询不符时，不向标准输出打印任何结果。Ctrl-C 直接终止本次查询。

使用没有执行节点的隔离 Rust Host 验证，中文、大小写混合 ASCII 及标点组合查询命中 21 条合成消息，分页为 20 条和 1 条。变更字面查询后没有结果，写操作幂等编号会被 Host 拒绝。
