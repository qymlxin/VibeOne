# Host v1 工作台操作

[English](operations.md) · [设计与原型](continuity.zh-CN.md) · [基础契约](host-v1.zh-CN.md) · [历史阅读原型](reader.html) · [队列原型](queue.html) · [消息原型](compose.html)

沿用授权、项目事务锁、按用户隔离的回执和请求大小限制。启动时在原迁移事务中补建可选表，不改写旧轮次。先更新 Host 与执行节点，再启用新输入。拒绝未知字段。

## 按需读取

GET /v1/projects/{project}/resources/{kind}/{id} 无查询参数和请求正文。只用原用户 Bearer 凭据及既有项目成员权限。设备、插件与执行节点均无权读取。缺失或越权时不返回其他资料标题。旧资料只允许个人 Host 中项目的唯一成员兼管理员读取本人的[独立资料表](portable-library.zh-CN.md)，服务端无此入口。

- library/{offset} 按更新时间倒序再按编号，每次最多 32 项。返回 {items:[{id,title,kind,updated,count}],more}。未导入则为空。archive/{uuid}.{offset} 每页 12 条，按原顺序返回 {items:[{seq,kind,timestamp,sender,senderIndex,text,bytes}],more}。偏移量为无前导零的非负十进制整数。逐字显示正文并注明来源，只有用户能选择和核对要带入新草稿的内容。
- images/{turnId} 读取该轮图片。概览、回执和历史页不含图片字节。queue/{sessionId} 只返回等待消息及实际执行顺序。inbox/current 只列出当前用户待处理的请求。不提供任何凭据、上游上下文、租约、隐藏推理或原始事件。

## 修改与执行

- 节点轮询可声明非空、不重复的 inputs 数组，只允许 effort、jpeg。省略时仅能领取普通文本。领取前必须匹配每个选项，同一会话内不越过不支持的队首。先升级 Host 再升级节点。模型不支持时保留 SDK 错误状态，不更换供应商或丢弃输入重试。
- turn.dispatch {id:sessionId,agentIds,text,images?,effort?} 按指定顺序选择 1 至 8 名不同的当前成员。按原队列 20 轮上限检查总容量，整组成功或全部回滚。首个子轮次 UUID 用作指派编号。每位成员独立续接，各计一轮。可选轮次信息保留指派编号、序号、总数、图片数和强度。原有 turn.send 格式不变。
- 客户端把图片重新编码为不透明底 JPEG 并展示预览，最多两张，各不超过 512 KiB，最长边 1600 像素，以 base64 传输。两个 Host 都拒绝格式不符、损坏或超限的输入。每次指派只保存一份图片。[Codex local_image](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) 使用私有临时文件，[Claude 图片块](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode) 使用官方流式输入。强度只提供共同支持的 low、medium、high，未选择时保持 SDK 默认值。
- 图片仅用单次扫描的基线 JPEG。画布导出时移除应用元数据。Host 核对 base64、尺寸、标记、终止位置，并通过 [zune-jpeg](https://docs.rs/zune-jpeg/latest/zune_jpeg/struct.JpegDecoder.html) 或 [image/jpeg](https://pkg.go.dev/image/jpeg) 完整解码。图片与消息在项目数据库中共同保留，项目成员点开才能查看。配对设备、提醒和插件均不接收图片正文。只添加获准交给所选成员的图片。执行节点在正常返回、SDK 报错和取消时清理临时输入。与原有 SDK 状态一样，使用私有存储，异常退出后检查清理。
- session.order {id,previous,turnIds} 校验完整的旧等待顺序，提交同一集合的新排列。禁止影响执行中租约和历史序号。turn.revise {id,previous,text} 要求原发起人和原始等待正文一致。多人指派经确认后不改写。后续新轮次追加到队尾，取消仍针对单独一轮。
- [Claude canUseTool](https://code.claude.com/docs/en/agent-sdk/user-input) 通过租约心跳带出脱敏且限长的请求。只处理已有范围内的单次 Edit、Write 和结构化 AskUserQuestion，其他工具拒绝。使用唯一请求号绑定原轮次与提交人。只有同一租约仍在执行时，Host 才接受一次决策。拒绝只读、他人、过期、新键重复确认及取消后的响应。回执不明确时按原键重试。停机或失去租约则中断。超时与错误不得自动同意。不给 Codex 模拟交互回调，不追加永久放行规则，不更换供应商会话。
- 使用官方 SDK 边界替身，检查同轮次和跨副本并发、非成员、容量、上传中断、取消、超时、无效选择、只读与重试。在原会话中显示待确认、已提交、已取消、过期和错误状态。用量只展示 SDK 返回的数值。
