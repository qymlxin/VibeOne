# 执行节点的输入选项

[English](node-options.md) · [交互原型](node-options.html) · [Host v1](host-v1.zh-CN.md) · [现有轮询](../../../apps/runner/chat/host.ts)

## 范围

[旧版引导](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/onboarding/OnboardingModal.tsx#L103) 帮助用户了解可用的 Agent。新版仅读取当前项目已认证的节点登记。参考 [Kubernetes 节点心跳](https://kubernetes.io/docs/concepts/architecture/nodes/#node-heartbeats)，分别展示最近是否在线和节点声明支持的输入。无需本地发现进程、运行 CLI、读取文件、检查登录或凭据、初始化 SDK、探测版本或发送模型请求。在线状态无法确认账号认证、具体模型、额度或计费。

## v1 兼容扩展

当前项目正式成员使用原有 `GET /v1/projects/{project}/space`。保留 `agents`、`sessions`、`engines`，增加 `inputs`。查询参数、请求次数和授权范围均不变。不对外发送实例名、时间戳、密钥、供应商配置、模型列表或项目内容。配对设备视图和插件汇总保持原样。

| 返回值                           | 含义                                                                                   |
| -------------------------------- | -------------------------------------------------------------------------------------- |
| `engines: []`、`inputs: []`      | 未配置节点，或距最近有效联系已满 45 秒。隐藏过期选项。                                 |
| `engines` 非空、无 `inputs` 字段 | 旧版 Host，无法确认可选输入。                                                          |
| `engines` 非空、`inputs: []`     | 当前节点没有声明可选输入。只确认默认推理强度下的文本输入。                             |
| 两者均非空                       | `inputs` 为 `["effort","jpeg"]` 的子集，顺序固定，对此项目单一节点上报的每种引擎生效。 |

现有节点轮询声明一至两个不重复的引擎，另可声明一至两种不重复的输入。省略输入声明将清除之前的选项。沿用 [Codex](../../../apps/runner/chat/codex.ts) 和 [Claude Code](../../../apps/runner/chat/claude.ts) 接入中已有的公开 SDK 参数。`effort` 对应低、中、高推理强度，`jpeg` 沿用每张不超过 512 KiB、最多两张 JPEG 的限制。查询返回空数组不会改变轮询请求合约。未声明某个选项的节点领不到要求该选项的任务。离线期间仍保留原始输入及排队顺序，实际能否领取由下一次轮询决定。

## 数据与兼容

两个 Host 分别增加一张按项目最多一行的附表。认证轮询事务同步写入输入标志、实例和数据库原生精度的最近联系时间，即使当前已有租约也要更新。被拒绝或回滚的轮询不生效。有效心跳和完成回执只续期匹配的声明。在查询引擎时一并匹配项目、实例和联系时间。登记信息变化且未同步声明时不返回可选输入。不同实例接管仍需满足时效和租约保护。任务租约为 60 秒，节点在线窗口为 45 秒。

个人节点移除时通过 [SQLite 外键](https://www.sqlite.org/foreignkeys.html#fk_actions) 级联清理。由于[离线导入工具](../../../crates/history-import/src/main.rs) 拒绝触发器和视图，两端均不新增触发器或视图。PostgreSQL 在原项目锁内使用[写入结果](https://www.postgresql.org/docs/16/queries-with.html#QUERIES-WITH-MODIFYING) 完成同步。无需提升库版本、额外轮询或增加 PostgreSQL 往返。升级前的记录没有输入声明，旧节点可以直接沿用。[Rust CLI](../../../crates/chat-cli/src/view.rs) 忽略附加属性，[桌面验收工具](../../../clients/desktop/verify-workbench.mjs) 只取会话列表。

## 界面与验证

「设置 → 执行节点」展示在线状态、最近在线的 SDK 名称、已声明的输入和心跳的验证范围。仅当用户选用的图片或推理强度没有得到节点确认时，才在输入框下方显示等待提示。保留现有选择并允许排队。连接异常、缺少字段时不显示已确认，过期或缺少节点也不会清除草稿。

用合成数据验证双引擎在线、单项支持、仅文本、缺失字段、离线五种场景。覆盖 320 到 1100 像素、明暗主题、键盘操作、保留草稿和排队。两个 Host 需验证新旧轮询交替、租约期间改变输入、未授权节点、过期与接管、跨项目隔离、旧客户端解码、旧表数据和 PostgreSQL 双副本。全程无需连接模型服务。
