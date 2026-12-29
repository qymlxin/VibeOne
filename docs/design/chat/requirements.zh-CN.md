# 对话旁边的需求空间

[English](requirements.md) · [原型](requirements.html) · [深色](requirements.html?dark) · [空状态](requirements.html?empty) · [加载](requirements.html?loading) · [报错](requirements.html?error) · [存储契约](../../adr/0006-one-workspace.zh-CN.md)

## 使用流程

在桌面项目导航和窄屏抽屉里提供**需求空间**。打开时加载随包的 App SDK 面板。沿用现有明暗主题、蓝色主操作、焦点环和弹窗。左侧检索在办与已归档列表，右侧查看详情。窄屏逐级打开与返回列表。宽 320 像素仍可操作。明确显示项目名称与可见范围。设置里可以隐藏本客户端入口。关闭时卸载并中止读取。模块加载失败、Host 较旧或更新失败时，聊天与其他工具继续可用。

记录标题、来源或工单、目标、优先级、阶段、验收条件、设计与评审意见。拆分任务并标记进度。支持全文检索、编辑、归档与恢复。这里保存规划记录。生产审批、签署证据、网关变更和发布使用各自权限。保留未知格式的记录。存储异常时提示重试，冲突时保留输入。放弃更改前先确认。不能覆盖未发送的草稿。只读成员仅查看，不能写入或交接。

核对过的选段可转为新需求。从已保存的需求选择规划、实施或评审提纲，核对准确文本后进入普通的成员或群组创建流程。收到创建回执后才把正文放到新对话输入框。使用模型仍须主动发送，原有[写入授权](personal-write.zh-CN.md)继续生效。交付时核对正文，生成 [CloudEvents 选段](intake-bridge.zh-CN.md)文件后独立交接。预览不会自动调用服务或代签。

## 扩展与验证

随包面板绑定一个项目和 `requirements` 集合。由可信客户端提供限定的读取、保存与起草操作。面板不接收 Host 密钥、本机文件、执行或审批权限。不扩展第三方插件权限。验证空插件目录、两个 Host、桌面重启、只读、作用域变化、保存中断、模拟冲突、卸载重试、主题和键盘操作。布局与可恢复归档参考原工作台、[Orca](https://github.com/stablyai/orca)、[Plane 工作项](https://docs.plane.so/core-concepts/issues/overview)和 [Vibe Kanban](https://github.com/BloopAI/vibe-kanban)，实现使用 VibeOne 自有代码。
