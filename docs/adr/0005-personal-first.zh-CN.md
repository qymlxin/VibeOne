# 0005 · 个人本地开发优先

[English](0005-personal-first.md) · [Host 边界](0004-chat-hosts.zh-CN.md) · [工作台设计](../design/chat/local-coding.zh-CN.md)

## 决策

VibeOne 先服务一位开发者，在本机读代码、写需求、改文件、看 Git 差异、运行终端并核对结果。保留四横条和现有个人数据布局。客户端展示、会话服务和代码执行分别授权。

- React 网页和 Electron 是接入端。Rust 个人 Host 管理回环连接、SQLite、队列、回执与权限。浏览器本机启动使用独立的持久目录。桌面个人包仍管理自己的 Host 和 SDK 进程。两种方式都不需要 Go、PostgreSQL、容器或企业实例。
- 需要跨端时可单独部署 Go 聊天 Host 和 PostgreSQL。保留 Host v1、浏览器、Rust CLI、双副本验证与有期限的只读设备授权。不同 Host 的数据库、授权和 SDK 状态保持独立。暂不做账号共享、跨库同步或原生手机包。
- 需求草稿、外部工具与个人任务以可选插件扩展。仅保留客户端插件注册、生命周期、显式能力授权和通用事件工具。终端、文件、Git 等工具按项目启用，停用时释放。核对后的选段可导出为 CloudEvents 文件，连接外部接收方的命令独立安装。没有插件、模型或外部服务也能读历史和编辑草稿。
- 编码智能体只通过官方 Codex SDK 和 Claude Agent SDK。保持个人版和独立执行节点配置隔离。绝不读取厂商凭据或会话文件、代理订阅、代管账号、替换运行时、模拟协议或加入模型传输插件。

## 原范围与恢复

[ADR 0006](0006-one-workspace.zh-CN.md) 取代本节。交付能力作为同一产品的可选工具保留。下文记录原决策。

本决定保留 0004 的双 Host 设计，暂停 [0002 的企业试点](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0002-delivery-platform.zh-CN.md)和 [0003 的分布式交付产品](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/adr/0003-distributed-delivery.zh-CN.md)。工单后台、审批、生产运维、部署器、网关、商业化、企业测试和发行流程退出当前源码树与依赖图。保留独立聊天服务本身的部署与鉴权。

最后完整快照是 [v0.4.0](https://github.com/qymlxin/VibeOne/tree/v0.4.0)（`b1153846829f51893e129725b3aa81b8940be717`）。如需重新启动独立交付项目，在新路径执行 `git worktree add --detach ../VibeOne-delivery-reference v0.4.0`，从该快照提取源码、锁文件、文档与对应测试。先确定接口和数据迁移方案，用脱敏副本验证，再按独立服务与插件对接。此改造不删除磁盘数据、不转换企业库、不改写历史。旧服务从自身版本继续运行。

## 构建和版本

普通功能提交做检查和测试，保留必要的测试构建，不生成分发压缩包。只有完成用户可感知、经过验收的小里程碑才考虑人工升版。以 `clients/desktop/package.json` 和同目录锁文件为准。合入 main 后确认相对推送前版本递增且验证通过才打包。根工作区版本不触发桌面发布。不自动创建标签或公开发行。历史发行包原样保留。

## 依据与验收

参考 [Orca 的多端接入](https://github.com/stablyai/orca)、[VS Code 扩展宿主](https://code.visualstudio.com/api/advanced-topics/extension-host)、[GitHub 工作流依赖输出](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#needs-context)及[已有的 Mira 布局调研](../design/chat/continuity.zh-CN.md)。仅借鉴交互和边界。

在干净检出中验证单人启动、重启恢复、空插件与更新失败、SDK 限制、终端和 Git，另验 Go 双副本与只读配对。验证普通推送、PR、升版、降版、锁文件不一致及缺少基线。基线不明时禁止打包。
