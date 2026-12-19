# 在验收主机验证编码引擎

[English](sdk-acceptance.md) · [执行器接入](workflow.zh-CN.md) · [验收单](../../deploy/pilot/ACCEPTANCE.zh-CN.md) · [设计](../design/delivery/sdk-acceptance.zh-CN.md)

验收时请分别记录以下三类结果。

| 命令 | 范围 | 联系厂商 |
| --- | --- | --- |
| `worker:check` | 已配置执行器及其本机 Git 检出 | 否 |
| `worker:probe` | VibeOne 主机上的所选项目与执行器策略 | 否 |
| `verify:sdk` | 全新合成项目与可丢弃仓库 | 仅单独确认费用后 |

## 提供密钥前先演练

在已核验源码根目录使用隔离的非 root 测试账号，需要 Git、Node 22.18 或更高版本和 npm。不要挂载客户仓库、个人账号目录、部署凭据、套接字或生产数据。本工具在同一个验收进程加载服务和执行器依赖，不监听 VibeOne 服务端口。项目配置、插件和外部请求均不能触发此命令。

```sh
npm ci --omit=dev --include=optional --ignore-scripts --workspace=@vibeone/server --workspace=@vibeone/runner
npm run -s verify:sdk -- --engine codex
npm run -s verify:sdk -- --engine claude
```

安装需要访问已批准的依赖或使用完整缓存。两个演练自身均为离线操作。检查结果中的 `mode: offline`、`run: cancelled`、`provider: not-contacted` 与 `checkpoint: unchanged`。这只验证选择、排队、领取、取消与本地文件处理，不能说明厂商密钥有效、模型可用或任务已由模型完成。

## 可选的计费验收

仅由责任人在确认厂商访问、预算、实际平台、数据留存和允许出站范围后运行。查阅 [OpenAI Codex SDK](https://developers.openai.com/codex/sdk/) 或 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) 及现行使用条款。使用本次验收专用的 API 密钥，在厂商侧设置消费限制。每条命令只发起一个分析任务，任务可能包含多次厂商请求。取消或失败仍可能计费。

每次**只选一个引擎**。由凭据系统提供一个私有普通文件，POSIX 下归测试用户所有、权限为 `0600` 或 `0400`，使用绝对路径。另一测试变量保持未设置。命令行不放口令，不复用登录会话，不转发已有厂商配置，不切换引擎。选定厂商可能处理提示词、合成订单场景及工具活动。

仅在批准 Codex 并已准备专用密钥时执行下列命令。

```sh
VIBEONE_TRIAL_CODEX_KEY_FILE=/run/trial/codex npm run -s verify:sdk -- --engine codex --accept-billing codex
```

Claude Code 需独立获批，并使用自己的专用文件。

```sh
VIBEONE_TRIAL_CLAUDE_KEY_FILE=/run/trial/claude npm run -s verify:sdk -- --engine claude --accept-billing claude
```

## 核对结果

`provider: completed` 需要实际 SDK 返回正数输出用量、从 `scenario.txt` 读到未出现在提示词中的随机核对值、有效结构化草稿、未变更的 Git 检查点和临时项目中匹配的成功记录。保留 SDK 上报的用量，账单另行核对。记录 JSON、受审提交、平台和 UTC 时间。此本地报告未签名，不影响生产项目及用量页。

失败时先查看报告类别。`possibly-billed` 需要先核对厂商侧活动，避免重复消费。应用在五分钟或收到中断信号时请求取消，不自动重试。若进程或主机异常终止，检查有无残留临时文件。撤销测试密钥。实际项目的执行器权限、运行中取消和获准的文件编辑仍需在批准的非生产项目单独验收。
