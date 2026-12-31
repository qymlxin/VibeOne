# 桌面迁移核对表

[English](main-parity.md) · [打包](chat-build.zh-CN.md) · [当前验证](chat-status.zh-CN.md) · [架构](../adr/0004-chat-hosts.zh-CN.md)

按 [2820a8a 的桌面、Host 与插件](https://github.com/qymlxin/VibeOne/tree/2820a8a)对照当前[工作台](../design/chat/continuity.zh-CN.md)。保留原安装和私有备份，使用独立配置验证。Host 管理项目访问、历史与任务队列。接入同一 Host 的客户端可以继续处理工作。切换 Host 不会搬运数据。

## 功能对照

| 功能 | 当前行为                                                                                                                                                                                                                          | 需要核对的边界                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 项目 | [个人项目](../design/chat/personal-projects.zh-CN.md)支持创建、改名、归档和恢复。[首页](../design/chat/overview.zh-CN.md)一次分页查询获得可访问项目的活动。置顶项目、显示分组、头像、分栏宽度是本机偏好。                         | 团队项目由运维配置成员。只有一位 Agent 的会话也对授权项目成员可见。                                         |
| 角色 | 保留管家，支持独立新建成员、[团队预设](../design/chat/team-editor.zh-CN.md)、调整成员。可选择一人，或核对顺序后指派给 1 至 8 人。                                                                                                 | 每人独立占用一个轮次和一份 SDK 上下文。每个项目同时只有一份执行租约。                                       |
| 导航 | [历史检索](../design/chat/lookup.zh-CN.md)、精确到轮次、阅读索引、每项目八个页签、[并排阅读](../design/chat/parallel.zh-CN.md)、置顶、归档、重置与[核对后删除](../design/chat/retention.zh-CN.md)。                               | 页签和草稿只在当前连接保留。重置保留文字。符合条件的归档才可永久删除。                                      |
| 输入 | 模板、@ 与斜杠菜单、展开编辑、推理强度、每次指派最多两张规范化 JPEG、[核对转交](../design/chat/handoff.zh-CN.md)、[多轮摘录](../design/chat/excerpts.zh-CN.md)、Markdown 原文和[差异复制](../design/chat/code-reading.zh-CN.md)。 | 不自动转发。新会话只带入核对后的正文，上下文独立，不重放附件和工具。                                        |
| 执行 | [队列排序](../design/chat/operations.zh-CN.md)、修改符合条件的等待消息、暂停、继续、取消与清空。刷新可看限长回答、进度和 SDK 提供的用量。                                                                                         | 每个会话最多 20 个等待轮次。只显示选定的公开进度，不展示工具原始输出、内部推理或完整事件回放。              |
| 决策 | [Claude 一次性回调](../design/chat/decisions.zh-CN.md)支持核对问题，开启编辑后可确认限定范围的文件变更。                                                                                                                          | 只有原发起人能在租约有效期内回应。文件确认展示路径和范围，不含完整补丁。不模拟 Codex 提问，不设置永久授权。 |
| 设备 | 窄屏浏览器可使用本人 Host 权限。[个人配对](../design/chat/devices.zh-CN.md)经两端核对后获得一个项目短时只读权，可撤销。[二维码](../design/chat/device-address.zh-CN.md)只含干净的 HTTPS 登录入口。                                | 配对设备不能发送、审批或使用本机工具。无原生手机包、共享入口、远程终端、隧道、证书安装或后台必达承诺。      |
| 插件 | 八个[可选聊天插件](../design/chat/apps.zh-CN.md)，本机工具可裁剪构建。支持[离线作者工具](../design/chat/portable-author.zh-CN.md)、[签名发布](../design/chat/portable-apps.zh-CN.md)、逐版本授权和清理。                          | 旧插件需明确适配。仅安装可信代码，不支持供应商插件、任意安装器、注入 Worker 或替代 Agent 传输。             |

## 需求和交付

以 [v0.4.0](https://github.com/qymlxin/VibeOne/tree/v0.4.0) 为交付基准。桌面与浏览器共用[需求空间](requirements.zh-CN.md)。原工单、方案评审、发布、网关与运维在独立的 [delivery/](../../delivery/README.zh-CN.md) 中。核对 CSV 和 CloudEvents 交接。保留已有部署与独立备份，桌面升级不会导入或转换原有交付库。

## 本机工具

[工具版](../../clients/desktop/README.zh-CN.md)有 12 个可选插件，离线本机视图与联网聊天分开。基础桌面、网页和配对设备没有本机桥接。每个项目最多选 32 个互不嵌套的目录，按会话记住选择。只有节点管理员能绑定[实际执行目录](../design/chat/session-roots.zh-CN.md)。

- 文件、编辑、图片和文件操作支持浏览、检索、限量预览、核对后编辑文本、新建文本、受控恢复和打开已批准的编辑器。[产物](../design/chat/artifacts.zh-CN.md)和[对比](../design/chat/desktop-review.zh-CN.md)使用本机明文，请另留备份。
- [文档阅读](../design/chat/desktop-reader.zh-CN.md)恢复 Markdown 排版、离线 HTML 阅读和独立 SVG 图片预览。被省略的内容可切换源码查看。不会执行 HTML 内的 CSS、表单与脚本。本机链接需明确点选，不执行 MDX。
- 变更插件支持暂存区与工作区差异、最近提交，以及单独核准的链接工作树和符合标准布局的吸收式子模块。[任务](../design/chat/desktop-tasks.zh-CN.md)可手动记录前后快照，按文件逐一核对恢复。扫描不能判断变更作者，不自动提交、合并或回滚。
- 终端以本机用户身份运行真实 Shell，能离开选中目录。脱离终端的进程可能继续运行。浏览器使用临时分区，支持页签内批注。[技能](../design/chat/desktop-skills.zh-CN.md)两次授权后查看选中的项目文档。[本机提醒](../design/chat/desktop-alerts.zh-CN.md)单独启用，只显示当前会话观察到的变化。
- [Mac 应用](personal-desktop.zh-CN.md)可启动本机 Host、允许本机浏览器访问或连接独立 Host。只有未开启网页访问的本机模式可以授权官方 SDK 调用已安装的 Codex 或 Claude Code。Codex 自行处理本机登录，Claude Code 需要开发者 API Key。默认只读，支持[本次授权写入](../design/chat/personal-write.zh-CN.md)。
- 保留[手动启动器](../design/chat/personal-launch.zh-CN.md)用于兼容。[保留模式](../design/chat/personal-retain.zh-CN.md)正常切换或退出时仅保存指定偏好、已提交的随手记和看板数据。请勿存放密钥。

## 迁移历史

1. 停止原写入程序，制作一致的私有备份。完整且空闲的独立会话可用 [v2 导入](../design/chat/history-v2.zh-CN.md)，另一种已记录的格式使用[索引版导入器](../design/chat/history-import.zh-CN.md)。确认后续引擎。旧角色和作者均按未核验的历史数据处理。
2. [群聊导出](../design/chat/group-archive.zh-CN.md)可生成单独归档。[个人资料库](../design/chat/portable-library.zh-CN.md)可核对后写入支持的个人与群聊只读副本。按原顺序查看，手动选取文字开启新对话。未支持记录、二进制附件、工具和供应商状态保留在原备份。
3. 确认前核对预览数量与排除项。用[导入样例](../../crates/history-import/tests)演练过期、重复、回滚与重启，另行核对[发布程序](chat-build.zh-CN.md)。构建通过无法证明个人备份或模型账号已验收。
