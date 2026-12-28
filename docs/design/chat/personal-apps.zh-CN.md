# 可选的个人工具

[English](personal-apps.md) · [应用生命周期](apps.zh-CN.md) · [工作台](continuity.zh-CN.md) · [离线目录](portable-apps.zh-CN.md)

工作区只保留受信任的基础管理能力。笔记、片段、简单表格、任务看板和用量报告可以分别由独立插件提供。交互参考 [Joplin](https://github.com/laurent22/joplin)、[Plane](https://github.com/makeplane/plane)、[Obsidian Kanban](https://github.com/community-archive/obsidian-kanban) 和 Mira 侧栏。不提供远程同步、分享邀请、接口凭证或共用供应商会话。

## 每个应用一项权限

沿用独立 App SDK、本地目录、明确核对摘要、候选版本原子替换和按作用域释放。Web 和离线发布器在原有单元素 permissions 数组中增加两个枚举值。拒绝未知权限与组合授权。权限复用可选的 workbench.request 桥接，CLI 仅检查与发布目录。

- **storage.local**。仅当前启用版本可调用 storage.read 读取 {revision,value}，不存在时都为空值。storage.write 接受 {expected,value}，expected 等于上次修订号。使用当前来源的 [IndexedDB](https://www.w3.org/TR/IndexedDB-3/)，键由项目、账号和应用 ID 组成。在同一读写事务内比较并替换。并发冲突或容量不足时不覆盖他人更改或丢弃未保存的编辑。每应用的 JSON 上限 512 KiB，空值表示清除此记录。停用保留已存内容，另行确认后才能清除。已替换、停用或退出登录的实例无法继续调用桥接。此项授权不提供消息、工具、选区、身份、通知或草稿。
- **insights.read**。只有用户点击的命令能请求 insights.current。客户端访问自身 Host 的项目只读汇总，异步调用前后都检查当前注册实例，丢弃失效结果。汇总提供状态数量、日期、在线情况和 SDK 报告的用量，不含消息编号、人员姓名、工具申请信息或供应商状态。缺失的用量单独标识，不推测账单、单价或额度。不落地、不定时执行。

运维方选择可用的插件包，每个项目和账号独立确认启用。同源受信 JavaScript 没有代码沙箱，必须核对代码并仅分发审核过的版本。避免保存敏感内容。IndexedDB 数据留在当前浏览器，可能被清理。业务接入、部署、SDK、凭证、授权、身份、回执和队列控制均不依赖这些插件。停用全部应用仍可使用正常聊天、搜索、审批与桌面工具。

验证清单字段、额外权限拒绝、数据隔离、并发写入、存储不可用、删除确认、更新失败、清理、重载和模拟用量。新界面各自先验证明暗主题与窄屏原型，再实施。
