# 轻内核与独立分发的扩展

[English](cluster-plugins.md) · [决策](../../adr/0003-distributed-delivery.zh-CN.md)

## 保留原有边界

[桌面设计](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/plugin-design.md)、[原 App SDK](https://github.com/qymlxin/VibeOne/blob/2820a8a/packages/plugin-sdk/src/app.ts)、[代次管理器](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/plugin-host/src/manager.rs)和[独立工具](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/workspace-tool-extensions.md)把生命周期与授权留给宿主。复用原 AppRuntime、Scope 和 plugin.json 简写。保留独立包发现、变更检查、显式授权、项目设置、启停、替换与清理。参考 [Grafana](https://grafana.com/developers/plugin-tools/reference/plugin-json) 分离清单与激活，参考 [Backstage](https://backstage.io/docs/frontend-system/architecture/extensions/) 将扩展位置与工具实现分开。

- 运维人员把审查过的 plugin.json 与自包含浏览器 ESM 模块目录发布到企业目录。项目管理员检查元数据并明确授权。浏览器不上传代码或运行包管理器。模块具有与网页相同的信任级别，可公开下载，禁止携带密钥。Scope 约束受支持的服务和清理流程，无法隔离恶意 JavaScript。禁止上架不可信包。
- React 管理展示、错误兜底、导航和宿主服务。原 defineApp 激活时按声明注册面板和命令。Rust 管理客户端代次选择与过期操作。先私下准备，通过版本条件后持久化、发布，再逆序释放资源。准备失败继续使用旧版。切换项目和注销时回收资源。更新工具无需重新构建 React 或重启 Go。
- Go 负责共享授权、回执与外部通信。订阅各有独立编号、事件选择、目标及重试状态。宿主不给 App 注入终端、文件系统、桌面浏览器权限、凭据、运维接口或模型访问。原桌面特权工具仍需要相应设备授权与运行环境。不恢复 ACP 或第三方模型桥。

## 插件中心

沿用原来的已安装与获取插件标签、搜索、选中列表及详情。名称、版本、启用状态和操作在前，功能、权限和配置在后。代次、摘要和 ID 收入技术信息。安装和更新需要确认授权，卸载需要确认，停用后仍可查看。窄屏列表与详情纵向排列。亮暗主题都明确处理空状态、等待、失败、焦点与重试。需求面板只收到精简快照，命令归属于对应代次。

## 首批独立包

交付核对插件提供完成数、自定义标签和检查缺项命令。依赖分析插件识别未完成的前置任务，提示优先完成哪一步可以解除最多阻塞。面板和操作都来自安装包。除计数外，分析只使用任务编号、依赖编号和状态。移除任何一个插件后，任务编辑、依赖环检查和审批门槛不受影响。外部订阅也按项目独立配置。今后新增功能先判断能否通过插件实现，再考虑改宿主。
