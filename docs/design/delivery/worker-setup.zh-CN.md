# 接入与验收项目执行器

分三层检查。专用主机能否准备干净工作区，令牌能否连接指定项目，获准的 SDK 任务有无实际完成记录。参考 [GitLab Runner verify](https://docs.gitlab.com/runner/commands/#gitlab-runner-verify) 将连通检查与领取任务分开，参考 [GitHub 自托管运行器](https://docs.github.com/en/actions/how-tos/manage-runners/self-hosted-runners/monitor-and-troubleshoot)和[开源实现](https://github.com/actions/runner)区分在线状态和工作结果。

## 页面与交互

管理员从「AI 执行」进入「执行器接入」。沿用项目面包屑、页面标题、返回入口和字号。两行复选项分别展示 Codex 与 Claude Code，标注官方 SDK 名称、项目是否开放、执行器心跳、近 30 个 UTC 自然日启动且有 SDK 用量回执的最近成功结果。可直达对应需求。区分未配置、策略受限、未在线、尚无回执。历史成功不代表当前连通。项目策略变更后不沿用失效选择。

下方核对项目和需独立确认的服务来源。私有主机路径留在执行器。浏览器仅在本地下载包含这两个标识、引擎白名单和协议版本的 JSON，不提供输入密钥或任意脚本的字段。未配置时可直接进入接入配置。演示样例清晰标记并禁止在真实主机使用。分别展示离线自检、平台检查、可能计费的操作和准确命令，启动轮询前提示费用。重试保留仍安全的选择。接线前用本地原型验证 320 像素、双主题、键盘、加载、空数据、无权、错误和数据过期。实页复验导航与下载。

## 授权与执行

项目状态使用管理员专属 GET。另以现有执行器令牌访问独立只读 GET，仅返回项目、来源、允许引擎与读写策略。检查不能注册在线状态或访问领单接口。交接方案只能是限长普通 JSON 文件，核对独立配置的服务来源、项目及实际配置的完整引擎集合。拒绝重定向、凭据错误、响应不匹配和超限返回。可选方案也适用于正常启动，在第一次领单前校验。保留仅用环境变量的原启动方式。

先做[离线检查](worker-check.zh-CN.md)，再用 `worker:probe` 检查平台。检查阶段不调用厂商、不发提示、不领取任务、不占额度、不改动业务。启动正式执行器可能立即产生费用。实际联调使用经审核的合成内容与只读任务。仅接纳通过项目鉴权的执行器返回的成功结果，且需包含两项用量计数。该回执供操作人员核对，不能代替厂商账单。采用与[用量报告](usage.zh-CN.md)相同的 30 天时间窗和项目隔离。

实际执行仍只经过 `apps/runner/sdk.ts` 内[官方 Codex SDK 流式结果和结构约束](https://github.com/openai/codex/blob/main/sdk/typescript/README.md)、[Claude Agent SDK 结构化结果](https://code.claude.com/docs/en/agent-sdk/structured-outputs)及其[公开权限选项](https://code.claude.com/docs/en/agent-sdk/permissions)。不加其他编码通道、可执行程序探测、账号导入或后备调用。本地验收需证明确切 API 请求、失败不泄露内容，排队任务、在线状态及归属均不改变。
