# 导出一份桌面 v2 群聊记录

[English](group-archive.md) · [私有备份步骤](history-v2.zh-CN.md) · [原版结构](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/protocol/src/space.rs) · [原版写入逻辑](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L1224-L1382)

可选的离线 Rust 命令在 Linux 或 macOS 上从独立 SQLite 备份读取一个桌面 v2 群组。无需 Host、App 权限、账号或网络。命令不能创建会话、推断回复关系或续接工作。未安装该命令时其他功能照常可用。

## 预览与确认

停掉旧守护进程，制作两份一致的备份，存入私有目录。不要使用或修改在线数据库。导出前在本机检查可见文本和姓名，自动检查可能漏掉秘密。可在备份上执行以下只读查询获取群组 ID 和消息数。

```sql
SELECT json_extract(g.value,'$.id'),json_array_length(g.value,'$.messages')
FROM kv_state k,json_each(k.value) g WHERE k.key='space_groups';
```

在仓库根目录构建，替换示例路径、群组 UUID 和摘要。输出目录仅限本人访问。预览只报告数量和摘要，不显示正文或姓名。核对数量后再运行第二条导出命令。

```sh
cargo build --locked --manifest-path crates/history-import/Cargo.toml
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" export-group --backup desktop-copy.sqlite --group GROUP_UUID --export group.json
"$tool" export-group --backup desktop-copy.sqlite --group GROUP_UUID --export group.json --apply --confirm DIGEST
```

## 依据与限制

- 在 `2820a8a` 中，一条消息可指派给多位 Agent，异步回复没有父消息 ID。保留 `kv_state.space_groups[].messages` 的原始顺序，按消息 ID 和完整内容逐条核对唯一的 `group_message_added` 事件，允许事件乱序到达。证据缺失、重复、多余或矛盾时拒绝导出。不拼接成员会话，不推断问答关系。提问可以没有回复。
- `io.vibeone.group-transcript.v1` 包含 `senderIdentityVerified: false` 和有序的 `messages` 数组。每条仅含 `timestamp`（Unix 毫秒）、`senderKind`（user 或 agent）、`senderName`、`senderIndex`（本文件内从 1 开始编号）和 `content`。姓名可能更改或重复，旧用户标签无法证明身份。没有原始 ID、标题、路径、凭据、工具和模型状态字段。请保护导出的明文文件。
- 仅以不可变只读模式打开独立普通文件。备份最大 512 MiB，群组目录最大 16 MiB，每份记录 1 至 5,000 条消息，姓名最多 256 个 UTF-8 字节，用户正文最多 32,000 字节，回复最多 128 KiB。拒绝异常结构及常见密钥标记。确认摘要绑定选中快照、导出内容和目标路径。仅新建私有 JSON 文件（0600），拒绝覆盖。
- 用合成 SQLite 数据验证交错回复、证据缺失、重名、过期确认、敏感字段、大小限制、文件权限和备份字节不变。运行 `cargo test --locked --manifest-path crates/history-import/Cargo.toml`。这些检查无法证明备份来源或所有安装版本的兼容性。
