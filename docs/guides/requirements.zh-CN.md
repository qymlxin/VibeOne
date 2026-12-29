# 从一条需求到一次交付

[English](requirements.md) · [Mac 上手](personal-desktop.zh-CN.md) · [交互与原型](../design/chat/requirements.zh-CN.md) · [存储约定](../adr/0006-one-workspace.zh-CN.md)

## 记录项目需求

进入项目，点击左边项目名下的「需求空间」。窄屏先展开左上角菜单。若入口被隐藏，在设置里打开「显示需求空间」。桌面和网页都能使用，无需开启模型或部署交付服务。

![示例需求的来源、验收条件、设计、评审、任务进度和交接入口](../images/requirements.png)

1. 点「新建需求」，填写标题和业务目标。可以补充来源工单、优先级、阶段、验收条件、设计方案、评审记录及任务，点「保存需求」。也可以在对话中点「引用新建」，检查并删减引用后点「将核对后的引用转为需求」。保存前再次检查可见范围。
2. 按工单编号或任务搜索，逐项勾选任务，按实际进展更新阶段。归档后可在「已归档」恢复。关闭面板或隐藏入口会保留已保存的需求。另一个窗口先保存时，请保留自己的修改，核对最新内容后再更新。
3. 点「起草对话」选择梳理需求、设计方案、拆解任务、实施开发、只读评审、验收检查或发布计划。核对正文，选择成员，确认新建对话。文字只会填入新草稿，发送前仍能修改。协作目的只是提示，权限按[本机授权](../design/chat/personal-write.zh-CN.md)执行。需要强制只读时请保持只读授权。

**谁能看到**　同一 Host 上有权限的项目成员可读，查看者不能修改或交接。临时配对设备和执行节点不能访问需求记录。记录保存在本机 Rust Host 的 SQLite 或所连接的 Go Host 的 PostgreSQL 中。每个项目的记录集合合计最多 512 条、4 MiB，每条序列化后最多 24 KiB。归档仍占用容量。不同 Host 和独立交付库之间不会自动同步。

## 打开完整交付工作台

所有用户均可按需使用[交付工具](../../delivery/README.zh-CN.md)。已有部署先备份各自的数据库与配置。不要将本机聊天目录当成交付服务的数据目录。

- 从发行页下载[交付工具包](https://github.com/qymlxin/VibeOne/releases/download/v0.5.0/VibeOne-delivery-kit.zip)和[校验文件](https://github.com/qymlxin/VibeOne/releases/download/v0.5.0/VibeOne-delivery-kit.zip.sha256)。在同一目录执行 `shasum -a 256 -c VibeOne-delivery-kit.zip.sha256`。校验成功后解压，打开 `install.html` 查看离线向导。运行服务需要解开 `VibeOne.tar.gz`，进入 `VibeOne/`，按包内说明安装依赖。保留的 `0.3.1` 用于原部署格式兼容。
- 从源码仓库体验时，在仓库根目录使用 Node.js 22.18+ 和 npm 10 运行下面两条命令。完整演示沿用原来的 Node.js 与 SQLite 服务，浏览器打开[本机工作台](http://127.0.0.1:4317/)。演示自动登录，仅用虚构数据。按[流程指南](../../delivery/docs/guides/workflow.zh-CN.md)体验收件、评审、依赖、验收、发布与运维。

```sh
npm run delivery:prepare
npm run delivery:demo
```

需要并发服务时按[Go 与 PostgreSQL 指南](../../delivery/docs/guides/cluster-demo.zh-CN.md)准备工具，运行 `npm run delivery:cluster`。它支持独立的收件、拆解、评审和验证流程，完整的旧渠道与运维适配仍由兼容服务提供。桌面程序不启动这些服务。

## 交接一条需求

打开已保存的需求，点「交接到收件箱」。选择格式、核对文字、移除敏感信息，点「生成交接文件」。浏览器点击下载，桌面复制生成内容并用纯文本保存为 UTF-8。预览不会自动提交。仅向有权接收该内容的项目交接。

- **工单 CSV**　进入完整工作台的「收件箱 → 导入工单」。核对项目、列映射和重复情况后确认。按[分拣步骤](../../delivery/docs/guides/ticket-imports.zh-CN.md)合并建单。
- **CloudEvents JSON**　CloudEvents 是事件封装格式。使用单独的 [chat-intake 工具](../design/chat/intake-bridge.zh-CN.md)，预演后核对来源项目、目标地址与确认摘要，再用目标端专用权限确认。重试时复用同一文件。

这里的评审记录用于整理讨论。正式审批、发布凭证、网关改动与生产操作仍由交付服务分别授权。
