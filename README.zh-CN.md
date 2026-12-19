# VibeOne · 需求交付平台

[English](README.md) · [产品设计](docs/design/delivery/product.zh-CN.md) · [架构决策](docs/adr/0002-delivery-platform.zh-CN.md) · [项目记忆](MEMORY.zh-CN.md)

将聊天消息与工单整理为共同维护的需求，评审设计、拆解开发、验证发布，再把生产事件关联回原始业务问题。企业独立部署，使用自有凭据。编码执行仅通过官方 Codex SDK 与 Claude Agent SDK。

## 从桌面版切换

本分支将以会话为主的桌面版、本地执行桥和原生打包替换为网页工作台、服务与独立执行器。旧版源码保留于 [2820a8a](https://github.com/qymlxin/VibeOne/tree/2820a8a)。`docs/archive` 仅描述历史版本。桌面数据独立保留，不做自动导入、凭据共享或降级迁移。旧的可执行插件不会被加载到交付服务。
