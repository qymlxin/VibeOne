# GitLab 工单签名收件

[GitLab Webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens) 从 19.0 起支持基于 [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks) 的签名令牌，19.1 普遍可用。[工作项事件](https://docs.gitlab.com/user/project/integrations/webhook_events/) 区分工单和其他工作类型。普通工单进入和 GitHub 一致的人工分拣流程，旧安装可通过可信 CloudEvents 网关接入。

绑定 GitLab 数字项目标识、准确的 HTTPS 仓库主页与独立签名令牌。通过 Standard Webhooks 官方库验证原始 JSON 字节、投递标识和时间戳，限定前后五分钟。拒绝仅提供静态令牌的请求。核对已签名正文中的项目身份。可单独开启 [GitLab 评论核实](gitlab-replies.zh-CN.md)，核对新增顶层工单评论。确认其他事件种类和动作但不入库。忽略机密工单，仅显式标记为非机密才收取。

仅接收打开或重开。按已配置实例、GitLab 项目标识与项目内工单编号去重，保留首次收件。仅保存仓库标识、工单编号、事件操作者用户名、标题和限长说明。从可信配置生成原文链接。正文不能发起编码或授权操作。若普通工单也可能包含当前 VibeOne 成员无权查看的材料，请勿启用。

沿用双色集成状态行和可勾选收件。显示已配置或未启用，隐藏令牌，复用原有空状态、加载、键盘和重试交互。验证 GitLab 与聊天联合选择、签名重投和来源追溯，验证期间不访问客户服务。

Chrome 走查了浅色集成列表、320 像素深色收件箱中的键盘勾选，以及 GitLab 和飞书消息合并建单。

## 测试发送端依赖

测试和回环发送端直接导入 Standard Webhooks。在根目录开发依赖显式固定发送端为 1.3.0，服务接收端保持 1.4.2，验证两版之间的协议兼容性。这样，安装测试工具不依赖编程 SDK 的间接依赖。仅安装服务时应能独立加载接收端。本次不涉及界面。
