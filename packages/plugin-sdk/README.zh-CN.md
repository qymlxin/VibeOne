# VibeOne App SDK

[English](README.md) · [应用约定](../../docs/design/chat/apps.zh-CN.md) · [示例](../../examples/chat-plugins) · [独立打包](../../docs/design/chat/portable-author.zh-CN.md)

在仓库根目录执行 `npm ci --ignore-scripts` 和 `npm run build:sdk`。这个私有 ESM 工作区提供 App 0.1。浏览器可用的入口 `@vibeone/plugin-sdk/app` 导出 `defineApp`、`AppRuntime` 和 TypeScript 类型。根入口还提供 Node 事件工具和生命周期管理。

## 草稿命令

可信的独立应用使用默认导出提供定义。在 `plugin.json` 声明每条命令，按需申请权限。插入草稿只需要 `composer.write`。[协作提纲](../../examples/chat-plugins/brief)是完整示例。聊天 Host 不向应用开放模型通道和消息提交权限。

```sh
npm run build:chat
npm run chat:apps -- --project VO examples/chat-plugins/brief
npm start
```

在项目中检查并启用应用。执行 `npm run chat:apps` 后刷新目录即可清空目录。重新构建网页同样会重置已装载的目录。通过 `ctx.scope` 或 `activate` 返回的清理函数释放资源。新版本激活失败时保留上一版本。启用的模块在页面中执行，信任前需审查源码和依赖。

## 可选 Node 工具

`event` 创建 CloudEvents 1.0 事件。`signedRequest` 返回正文与请求头。`verifyRequest` 核对原始字节与五分钟时限。调用方自行选择传输方式，在客户端以外保存密钥，校验来源、类型、主题和载荷，按来源和 ID 去重。参见[往返测试](test/events.test.ts)。[摘录连接器](../../tools/chat-intake)独立安装。

旧交付系统的专用导出保留在 [v0.4.0 快照](https://github.com/qymlxin/VibeOne/tree/v0.4.0/packages/plugin-sdk)。原调用方迁移前应继续使用该快照。
