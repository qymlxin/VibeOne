# VibeOne 交付记忆

从下方最近一条记录及[方案](docs/design/delivery/product.zh-CN.md)开始阅读。每个功能提交同步更新这两个文件。提交遵循英文 ASCII Conventional Commits。不要写入凭据、本机路径和客户数据。

## 决策与验证记录
- 从 2820a8a 出发。已调研 Orca、Dimo、Plane、Symphony、Argo、已有运维方案和官方契约。见 docs/design/delivery/research.zh-CN.md。编码仅用官方 SDK，整理机器人独立。
- ADR 0002 替代桌面 ADR 0001。已定义需求阶段、评审权限、部署回执与异常验收，生产代码前需先做原型验证。
- 已设计工作台、收件、评审、执行、发布和资源视图。原型转正前检查双主题和手机体验。
- 原型验证通过。构建后运行 prototype/delivery/verify.py。复用布局、小屏短标签、下一步动作与弹窗焦点规则。
- 本分支退出桌面运行时、ACP 依赖、启动脚本与桌面打包。旧版源码与测试见 2820a8a，历史文档已归档。保留生命周期工具。依赖安装、SDK 与原型构建通过。
