# 定位当前项目的历史消息

[English](lookup.md) · [交互原型](lookup.html) · [Host 协议](host-v1.zh-CN.md) · [原版搜索](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/search/GlobalSearchPalette.tsx)

## 使用流程

保留 Ctrl 或 Cmd K 和即时标题筛选。原版搜索覆盖当前会话与每组最近六条消息。新增「查找历史消息」，由用户主动检索项目内全部未归档对话中的提问和回答，覆盖未加载的历史页。输入时不自动发起请求。查阅 [GitLab 精确查找](https://docs.gitlab.com/user/search/exact_code_search/) 的字面匹配方式。结果显示会话标题、轮次、时间、提问或回答、短文本片段。以纯文本高亮关键词，不解析 HTML 或 Markdown。按会话 ID 和轮次进入匹配位置，保留其他会话的草稿。目标已不可用时提示。定位和前后文由主界面处理。

沿用现有弹层和键盘焦点，窄屏下查找按钮在标题筛选结果之前。区分参数校验、查找中、取消、重试、无匹配、部分完成与继续查找。修改关键词、切换项目或关闭弹层后取消旧请求并清除片段。遇到空窗口时，每次用户操作连续查询最多八个窗口，之后提供「继续查找」。取消或出错时保留进度，支持返回上次结果。验证 320 像素折行、暗亮主题与键盘操作。

## 隐私与协议

`POST /v1/projects/{project}/lookup` 只允许已授权项目成员本人访问，含只读成员。要求同一 Host 的严格 Origin 和 JSON。只读，不传 Idempotency-Key，不接受 URL 参数或 Cookie 身份，不缓存、不调用插件或模型、不记录搜索词。反向代理和运维日志也应保护请求体。排除已归档会话、个人旧档、隐藏上下文、附件、工具步骤和密钥。

请求体 `{query,before?}` 限制 1 KiB。去除首尾空白后接受 1 到 80 个 Unicode 字符，禁止控制符。按字面子串匹配，忽略 ASCII 字母大小写，中文、标点与通配符原样匹配。不使用正则、重音折叠或分词。提问与回答均命中时取提问。响应 `{items:[{sessionId,title,seq,updatedAt,source,snippet}],scanned,before?}`，source 为 `text` 或 `answer`。命中词两侧各截取最多 40 个 Unicode 字符，并标记截断。时间戳为 Unix 毫秒。

按写入次序倒序查找。游标为当前项目最后检查的一轮消息 UUID，包括跳过的已归档行。只在本项目解析，拒绝未知及其他项目的游标。scanned 表示已检查的行数，不返回全局数据库序号。每个请求最多返回 20 个命中，检查 4096 轮和 1 MiB 的提问与回答。空结果页仍可能有后续窗口。游标之后的查询不包含新插入的记录。修改或归档可能影响后续查找，重新搜索可更新结果。

## Host 开销

[SQLite 三元组全文检索](https://www.sqlite.org/fts5.html#the_trigram_tokenizer) 会忽略过短的查询，[PostgreSQL 三元组检索](https://www.postgresql.org/docs/current/pgtrgm.html) 在部分条件下会扫描整个索引。本方案允许匹配单个汉字。仅增加按项目与写入序号排序的索引，按行数与字节数限制每次工作量。参考 [SQLite 字节长度](https://www.sqlite.org/lang_corefunc.html#octet_length)、[PostgreSQL 字符串函数](https://www.postgresql.org/docs/current/functions-string.html) 和[有序索引读取](https://www.postgresql.org/docs/current/indexes-ordering.html)。无需新服务或数据库扩展。数据库只接收项目、游标与限制参数，搜索词保留在 Host 进程内存。

保持 SQLite 原写连接可用。启动时额外打开一条核验身份的只读 [WAL](https://www.sqlite.org/wal.html) 连接，拒绝跟随符号链接。在只读事务内复核个人项目状态。每次只执行一个有限的 [Tokio 后台阻塞任务](https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html)，停止已放弃的任务。Go 单独限制查询并发，使用 PostgreSQL 只读快照、请求截止时间和有界数据传输。用合成数据验证长回答、中文、游标隔离、编辑、归档、只读权限、设备与节点拒绝、取消、过时响应、2.5 万轮和并发读取。

SQLite 发布版复测及穿插工作区请求的方法见[个人 Host 历史读取负载](insights.zh-CN.md#实现与验证)。

### 复测 Go 查询

Go Host 在同一只读快照中先检查 32 轮，仅在需要时读取剩余额度。将 `CHAT_TEST_DATABASE_URL` 指向一次性 PostgreSQL，在 `services/chat` 下执行以下命令。

```sh
CHAT_TEST_HISTORY_LOAD=1 go test -count=1 -run '^TestLookupLoad$' -v ./internal/host
```

测试使用独立 schema 和 2.5 万轮合成数据，48 个并发客户端分别检查常见词、无命中和连续 7 个窗口。双 Host 在同一进程使用独立连接池。计时包括身份验证、PostgreSQL 和 JSON 编解码，不包含外部网络和网关。脚本打印分位数，各机器不强制相同耗时。

### 停机与离线导入

正常退出时先等待 HTTP 请求结束，停止租约维护，再在写连接仍然打开时关闭只读连接。阻塞任务可能比取消的请求活得更久，退出时需要先取得读取锁，等后台任务释放连接。普通析构也按 [Rust 字段声明顺序](https://doc.rust-lang.org/reference/destructors.html) 先释放读取端，再释放写入端。由 SQLite 自行完成 [WAL 清理](https://www.sqlite.org/walformat.html)，不手工删除文件或放宽导入校验。测试个人 Host 在没有其他连接时接收 SIGTERM，验证 WAL 与共享内存文件释放，重启仍可见提交过的数据。
