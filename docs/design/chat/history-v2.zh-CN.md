# 离线导入桌面 v2 会话

[English](history-v2.md) · [索引版 v1 备份及私密文件注意事项](history-import.zh-CN.md) · [桌面 v2 存储结构](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/store.rs) · [事件写入逻辑](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)

[只读群聊归档](group-archive.zh-CN.md)将有序消息单独导出，不推断群消息与异步回复的关联。

`2820a8a` 的 Electron 默认连接使用 `vibeone_v2.sqlite3` 的守护进程。它将会话序列化到 `sessions.payload` 并记录事件，与同一版本 `crates/storage` 的索引历史结构不同。可选 Rust 离线导入器默认沿用索引版。导入桌面格式时须显式指定 `--source desktop-v2`。禁止按文件名猜测来源或在两种格式间自动回退。工具无需插件授权、运行中的 Host、SDK、账户密钥或网络连接。Host 和其他客户端可独立使用。

## 操作步骤

1. 停止旧守护进程和全部客户端。使用 [SQLite 备份机制](https://sqlite.org/backup.html) 生成一致的独立备份，确保没有日志、WAL 或 SHM 附属文件。另存一份不改动的副本。将两份备份放在私有目录中，切勿选择原库。只在本机检查备份，例如用 `SELECT id, updated_at FROM sessions ORDER BY updated_at DESC` 查会话。人工核对正文是否含机密。自动检查无法发现所有敏感信息，也无法证明备份的来源。
2. 将独立的个人 Rust Host 启动一次并停止。导入前备份目标库和配置。目标项目只允许一位身份匹配的管理员。日后获准加入项目的人也可能看到档案。路径、标识、标题和回执均须保密。
3. 按[离线导入指南](history-import.zh-CN.md)构建。替换下列示例值并预览单个会话。命令输出数量与确认摘要，不输出消息正文。核对两端备份、源会话、目标项目和计划数量后再确认。

```sh
tool=crates/history-import/target/debug/vibeone-history-import
"$tool" --source desktop-v2 --backup desktop-copy.sqlite --session SESSION_UUID \
  --target personal/chat.sqlite --config personal/host.json --project VO \
  --owner owner --title "Desktop archive" --archive-engine codex
```

旧版配置允许修改，无法根据末次配置核实每一轮实际使用的引擎。归档时须明确选择 `--archive-engine codex` 或 `--archive-engine claude`，仅为恢复后可能发送的新消息指定目标成员引擎。历史作者和引擎均标记为未核验。工具不读取旧版模型配置，不恢复 ACP，不重放文本，不启动 SDK，也不复制供应商上下文。

仅导出 JSON 时，将从 `--target` 起的参数替换为 `--export new-private.json`，无需选择引擎。两种操作默认只预览。审核后以同一命令追加 `--apply --confirm DIGEST`。计划变化须重新预览。导出不会覆盖已有文件。通过校验的会话以归档、暂停、无任务的状态写入。导入与按格式区分的回执在同一事务中提交，同一会话的其他副本无法重复导入。恢复归档并继续队列也不会自动重发历史。请把历史正文作为不受信任的数据处理。

## 准入与验证

- 仅接收独立且空闲的会话。核对快照和数据库行中的 UUID、标题、工作目录、状态和更新时间。工作目录只用于比对，工具不会打开它。存在排队项、附件、未完成或矛盾的步骤、重复轮次、回复缺失、失败、取消、未知字段或时间顺序异常都会拒绝。排除已绑定 Agent 或团队的会话、群消息引用以及含旧版群路由前缀的提示词。不推断原用户身份。
- 按 SQLite 写入顺序，将轮次列表和所选会话持久化的 `turn_started`、`turn_completed` 事件逐对核验。标识、时间、问题原文、最终答复和成功状态必须一致。不用流式增量或思考内容补全。其他会话、工具事件、私有步骤、文件变更及产物均不会成为消息。导出与导入都拒绝不完整问答。
- 复用只读不可变备份访问、大小上限与敏感文本检查。快照最多 32 MiB，每会话最多 1,000 轮，省略的步骤、变更和产物合计最多 50,000 条，问题最多 32,000 个 UTF-8 字节，回复最多 128 KiB。归档使用记录中的轮次开始与结束时间。无法核验的会话留在原备份中。
- 用临时合成数据库分别覆盖两套旧结构。核对源文件字节不变、预览、确认、过期计划、重复副本、错误格式、排除群聊、缺失事件、敏感正文、回滚及归档后无可执行任务。使用 `cargo test --locked --manifest-path crates/history-import/Cargo.toml` 运行测试。合成样例无法证明所有已安装版本都兼容。
