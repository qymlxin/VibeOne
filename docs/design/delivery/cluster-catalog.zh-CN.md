# 项目 App 插件目录

[English](cluster-catalog.md) · [扩展生命周期](cluster-plugins.zh-CN.md) · [桌面清单](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/manifest.ts) · [代次管理器](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/plugin-host/src/manager.rs)

## 运维上架

目录沿用桌面 App 的契约和激活代次。参考 [Grafana](https://grafana.com/developers/plugin-tools/reference/plugin-json)，从 `plugin.json` 读取元数据。运维人员审查两个文件，在服务器上选用独立且内容固定的目录上架。API 不接受上传，也不拉取仓库。通过 [Go 目录句柄](https://go.dev/blog/osroot) 只读取两个普通文件，拒绝链接、特殊文件、读取中发生变化的文件、多余条目和超大输入。

- `plugin.json` 最大 32 KiB。使用简写清单，含 `id`、`name`、`version`、可选 `description` 与 `author`、`app: "app.mjs"`、`permissions: ["workspace.read"]`、`panels` 和可选的 `commands`。贡献项可写编号，或含 `id` 与 `title` 的对象。至少一个面板。面板与命令编号不重复。拒绝未支持字段，包括后台进程、处理器、供应商、模型循环和原生工具等声明。
- 可选 `config` 按字段名声明 `title`、`type` 与 `default`。仅支持布尔值和最多 240 字符的单行字符串。项目成员可见，严禁存放凭证。
- `app.mjs` 最大 1 MiB。使用 [JavaScript 语法树](https://pkg.go.dev/github.com/tdewolff/parse/v2/js) 静态解析，不执行文件。要求唯一默认导出，拒绝导入和从外部模块转导出。此检查只确认打包条件。同源 JavaScript 拥有应用级信任，上架前必须审查源码和实际构建产物中的外部通信、副作用、模型调用和敏感信息。

按顺序拼接原始清单字节、一个零字节、原始模块字节，计算 SHA-256。不可变快照和目录指针在同一事务内保存。按摘要读取公开模块时复核内容。所有上架版本都可公开下载，包括卸载后的旧版。摘要用于识别内容，不能验证作者身份。

## 项目激活

1. 管理员可见最新候选和已装版本。普通成员仅能查看本项目已启用的安装副本，看不到候选。浏览器先私下准备候选，再提交变更。
2. 通过项目命令接口发送 `plugin.install`、`plugin.update`、`plugin.configure`、`plugin.enable`、`plugin.disable` 或 `plugin.uninstall`，携带 `id`、当前 `generation` 与幂等键。安装和更新须明确确认最新候选摘要和权限。安装、更新、配置须提交设置对象。缺省字段使用声明的默认值。多余字段与类型不符均拒绝。
3. 安装与更新时锁定对应目录指针，比较代次前锁定项目安装记录。首次安装的预期代次为零，安装后启用。更新保留启停状态。每次成功变更递增代次，卸载也一样。卸载清空设置与生效摘要并保留计数。过期与并发变更产生冲突。被拒绝的变更不影响旧版。
4. 安装状态、审计记录和待发事件共同提交。事件摘要不包含设置、源码与校验原文。客户端仅发布已准备好的代次，通过 SDK 清理旧注册项。

隔离测试覆盖清单错误、缺少授权、候选摘要过期、并发安装、项目隔离、更新失败、重新安装、不可变模块完整性以及文件类型限制。

## 浏览器宿主服务

只读面板可用 `workspace.read` 读取当前需求编号、阶段、版本、任务依赖和验收计数的副本。[示例目录](../../../examples/cluster-plugins/)的交付核对与依赖分析仅需该权限。可选[评审插件](cluster-review-assist.zh-CN.md)按顺序声明 `["workspace.read","review.assist"]`，可额外通过 `review.status`、`review.queue`、`review.cancel` 获取评审视图、申请和取消评审。权限以项目配置、成员角色与服务端授权为准。

宿主等待模块导入最多八秒、异步激活最多五秒。超时后迟到的结果不能替换活动版本。卸载立即移除扩展并开始清理，重新启用时读取已保存的项目设置。计时器不能中断同步阻塞的 JavaScript。使用 `ctx.scope.add` 登记清理函数，使用 `ctx.hooks.on('requirement.changed', ...)` 在切换需求时丢弃过期结果。可选的 `ui.element` 和 `ui.refresh` 复用宿主渲染环境。
