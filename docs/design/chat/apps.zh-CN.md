# 聊天插件

[English](apps.md) · [工作台](workbench.zh-CN.md) · [App SDK](../../../packages/plugin-sdk/src/app.ts) · [交接收件](intake-bridge.zh-CN.md)

管理员构建展示端后，明确指定审核过的本地目录。每个目录提供自包含的 app.mjs，默认导出 App 0.1，并按[示例](../../../examples/chat-plugins)提供 plugin.json。不引入外部模块或额外传输方式。更换目录无需重编 Host 或展示端。

```sh
npm run build:chat
npm run chat:apps -- --project VO examples/chat-plugins/brief examples/chat-plugins/excerpt examples/chat-plugins/references examples/chat-plugins/notify
```

省略 --project 则面向所有项目。不给目录会清空清单。默认构建没有插件，本地演示另行安装示例。静态目录公开可读，只影响发现，不能作为授权依据，不得放入机密。各副本部署一致资源。不可变模块按 SHA-256 命名，浏览器校验子资源完整性，整体原子替换清单。保留旧模块直到旧窗口退出。用户主动刷新目录，条目移除后停用，升级重新征求同意。候选激活失败时当前标签页继续使用旧版本。存储可用时重新加载仅恢复同源、同项目、同账号已授权的完全相同的包。Rust 负责代次校验，AppRuntime 管理声明的命令、面板和清理。

侧栏的项目插件弹窗显示版本、用途、权限、摘要及操作，错误就地展示。输入框拼图按钮提供命令，通过 composer.write 插入可编辑的提纲。可选面板展示使用提示。消息操作打开可编辑的分享预览。仅选中的 selection.read 命令在调用期间可通过 snapshot 取得该片段和项目 ID，返回后清除。不传递整段会话或 Host 密钥。无执行、提供商、自动发送或审批权限。[本地引用插件](references.zh-CN.md)支持预览所选文件，收到 chat.commands.closed 事件即释放文件引用。[执行提醒](notify.zh-CN.md)仅在手动开启后通过 activity.read 订阅当前项目的会话标识和执行状态。四个示例无需配置，全部停用后隐藏相关操作。浏览器可下载 JSON。沙箱桌面端可以从结果框复制 JSON 后自行保存。验证键盘焦点、窄屏和停用清理。

只允许经审查的可信代码。同源脚本能直接访问页面，声明权限描述 SDK 能力，不提供沙箱隔离。原交付系统的插件配置、签名订阅及授权仍由独立交付系统管理。
