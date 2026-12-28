# 一次分页请求读取跨项目动态

[English](overview.md) · [交互原型](overview.html) · [读取负载](load.zh-CN.md) · [Host v1](host-v1.zh-CN.md)

原首页每 12 秒对每个项目各请求一份完整空间，连成员职责、归档会话和成员关系都会传输。侧栏沿用当前项目空间。首页只请求一次经过鉴权的可见标题和计数。Host 已负责授权和会话索引，应用拿不到额外数据，无需改库、请求模型或增加服务。

## 契约与开销

GET /v1/me/activity/{filter}/{page} 的筛选为 all、active、waiting 或 recent，页码采用从 0 开始的无前导零十进制数，上限 999999。不接受查询参数、正文、节点或配对设备凭据、回执键。主身份按既有项目权限访问，包含只读角色。个人项目在同一只读快照内校验。归档及无权访问的会话不计数、不列出。

返回 {counts:{active,waiting,recent},items:[{project,id,title,updatedAt,active,paused,queued}]}。执行中优先。其他暂停或有排队消息的对话归入待处理，其余为最近。按此优先级、更新时间倒序、项目和会话 ID 字节序升序排列。每页最多 24 条，空页仍返回计数。每次查询使用新快照，并发更新时记录可能跨页。使用现有历史读取资源上限。借助 [SQLite](https://sqlite.org/lang_with.html) 和 [PostgreSQL](https://www.postgresql.org/docs/current/queries-with.html) 公用表表达式投影和汇总，无需读取消息正文或角色详情。

## 界面与验收

保留首页标题、新建对话和分类标题。加入可折行的状态筛选及总数，每条对话一行，回车进入对应项目和会话。翻页按钮有独立名称。首页可见时自动刷新第一页，后续页提供手动刷新，减少阅读时跳动。[查询键](https://tanstack.com/query/latest/docs/framework/react/guides/paginated-queries)区分已授权身份、筛选和页码。提供加载、空结果、已失效页、离线与重试，不在另一范围内展示旧数据。保留全部草稿。两端覆盖键盘、320 像素与桌面双主题、只读角色、个人项目归档、无消息正文、计数一致、翻页与每次刷新只发一个请求。
