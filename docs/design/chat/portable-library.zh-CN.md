# 桌面 v2 对话的个人资料库

[English](portable-library.md) · [单聊导入](history-v2.zh-CN.md) · [群聊证据](group-archive.zh-CN.md) · [旧版记录](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/session.rs) · [原版写入逻辑](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)

## 范围

可选 Rust 导入工具独立于 Host。个人用户明确选择独立 SQLite 备份、目标库和项目清单。命令只需本地文件访问，无需 App 权限、网络、SDK、供应商状态或在线服务。未安装时现有会话及[索引版导入器](history-import.zh-CN.md)仍可使用。群聊中一条回复可能出现在多个问题之后，保存的文本也可能没有关联轮次。独立保留顺序，不补猜关联，不授予旧身份访问权，不创建模型任务。

个人 Host 资料库只保存只读文本与附件标签。读取人必须是资料所属项目唯一的成员及管理员，并且与归档记录的所有者一致。新开对话要另行选择当前成员，没有继承的上下文。加入草稿前须人工核对。导入的文本一律按不可信资料处理。

## 命令行设计

1. 停止旧应用，制作两份[一致的备份](https://www.sqlite.org/backup.html)。用独立个人 Host 初始化目标后停机，备份整个私有目录。只在副本上操作。所选备份、配置、目标库及可选清单需放在私有目录，文件权限仅限所有者。命令拒绝链接、他人所有的文件、带附属日志或 WAL 的数据库及使用中的目标库。工具无法核验备份来源或日常使用的配置是否与所选文件一致。
2. 在本地核对备份中可见的消息、名称与保存资料。不要将标识、标题或确认摘要写入日志。使用清单可避免在命令行历史中记录逐项选择。每份资料都设置新标题。可在私有副本上用 `SELECT id, updated_at FROM sessions` 和[群聊查询](group-archive.zh-CN.md)获取标识，无需查看旧配置、认证数据或 SDK 设置。
3. 在仓库根目录用 `cargo build --locked --manifest-path crates/history-import/Cargo.toml` 构建。单份导入可选 `--group UUID --title TITLE`、`--session UUID --title TITLE` 或 `--agent-session UUID --title TITLE`。后两者都填写会话标识。一次性批量操作时用 `--batch PATH` 替代单份选择，指向 1 至 32 项的 UTF-8 JSON 数组，最多 64 KiB。请先替换示例标识。

```json
[
  { "kind": "group", "id": "GROUP_UUID", "title": "上线评审" },
  { "kind": "agent", "id": "BOUND_SESSION_UUID", "title": "评审成员笔记" },
  { "kind": "conversation", "id": "SESSION_UUID", "title": "设计草稿" }
]
```

```sh
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" archive-desktop --backup copy.sqlite --batch selection.json \
  --target personal/chat.sqlite --config personal/host.json --owner owner --project VO
```

首次运行仅在标准输出显示一份 JSON，内容限数量与确认摘要。请核对资料、略过项和附件元数据数量。保持参数不变，加 `--apply --confirm DIGEST` 才会写入。成功后返回相同汇总，`applied` 为 true。过期、格式错误、重复或越权请求以非零状态退出，标准错误显示简短原因。文件发生变化时先检查再重新预览。重试前不能假定需要再写一份。

## 证据与存储

- 仅在守护进程已停止后以[不可变只读模式](https://www.sqlite.org/uri.html)打开源库，限制为 512 MiB。逐条核验[群聊记录](group-archive.zh-CN.md)与对应事件，按原始快照顺序保留。姓名不视作已验证身份，同一份资料中的每位发件人使用固定编号。禁止输出原标识、文件路径、工具步骤和供应商配置。
- 个人对话逐轮核对已完成的空闲状态、时间、问题和回复与事件日志完全一致。指定绑定会话时，旧会话和项目需有唯一匹配的成员。排除群组内部指派以及无法确认属于个人对话的产物。用户和助手使用未核验的通用标签。现有单聊导入命令仍严格排除绑定、群聊与附件。
- 附件和文本产物需与保留的 `session_updated` 快照核对。每个附件只保留文件名和原始大小，不含预览或二进制内容，按顺序放在提问后。保存文本按产物数组的原顺序附于末尾。永不沿旧路径读取文件。只有附件的空提问仅生成附件条目。出现矛盾记录、未知状态、疑似敏感内容或超限时拒绝整批操作。自动校验可能漏掉秘密。
- 每份资料 1 至 5,000 个条目。每批最多 20,000 个条目和 32 MiB 正文及标签。提问最大 32,000 个 UTF-8 字节，回复与文本产物最大 128 KiB，标题最大 240 字节，标签最大 256 字节，原附件最大 4 MiB。个人会话仍限制为 1,000 轮。
- 个人库中可选的 `vo_library(id,project,owner,title,kind,updated,count,source_hash)` 和 `vo_library_entries(archive,seq,kind,timestamp,sender,sender_index,text,bytes)` 独立于会话。资料使用新的 UUID 和 `group` 或 `conversation` 类型。条目序号从 1 开始，类型为 `user`、`agent`、`attachment` 或 `artifact`。时间为 Unix 毫秒。文本大小为 UTF-8 字节数，附件正文为空。附件与产物标签存放于 `sender`，对应 `sender_index` 固定为零。
- 确认摘要绑定有序计划、源证据、目标路径与元数据、私有配置、项目、所有者及标题。即使来自另一个副本，同一计划或目标库也拒绝重复的来源。使用一个 [SQLite 事务](https://www.sqlite.org/lang_transaction.html)提交所有资料和条目，保留 Host 主库版本、现有会话、执行轮次、租约及凭据不变。撤销已完成的导入需先停机，并在进行后续修改前恢复已验证的导入前备份。

## 选择项目

显式配置的目标项目仍要求所选用户是唯一成员兼管理员。通过[个人项目管理](portable-cli.zh-CN.md#个人项目)创建的项目也可用生成的完整编号选择。仅当 `host.json` 和 `chat.sqlite` 在同一私人目录，且保留唯一用户兼管理员 `owner`、默认 `VO` 和原有密钥变量名时，才认可该注册表。写入锁内再次核对项目编号、所有者、未归档状态和预置管家。不会打开用户或节点密钥。注册表缺失、出现额外用户、项目归档或缺少管家时停止导入。兼容原有版本一的主表和可选指派表。

## 验证

在临时数据库中验证建表、所有者隔离、分页、重复与回滚。用合成记录检查群聊事件乱序、混合单聊与群聊、证据缺失或变化、只迁移附件元数据、无效清单、过期确认、重复备份、权限、源文件字节不变与队列为空。运行 `cargo test --locked --manifest-path crates/history-import/Cargo.toml`。

## 批量群聊校验

旧桌面版事件表没有群组索引。预览 32 个群会重复读取同一张表 32 次。把所选群编号作为一个绑定参数传入，群快照数组和群消息事件各扫描一次。按群组、消息两个标识联合核对，证据缺失、重复、错配或多出时整批拒绝。发件人编号仍按群独立计算，最终按清单顺序生成资料。清单中没有群聊时无需读取群快照。

在 33,042,432 字节的独立合成备份里创建 32 个群、256 条选中的消息和 8,000 条无关事件。原型查询恰好返回 256 条，执行计划只有一次 `SCAN events`。开发机上旧版优化构建的三次预览耗时中位数为 768 毫秒。验证时让两个版本使用相同的新夹具，确保预览统计和确认摘要完全一致。这一测量仅覆盖本地离线操作。
