# 集群只读辅助评审

[English](cluster-review-assist.md)

## 决策与参考

评审面板是可替换的项目 App 插件。受信任的 Go 宿主管理成员、策略、执行租约、数据校验、审计和独立人工审批。插件仅申请当前需求与宿主限定的辅助评审操作。面板不能读取仓库、工作区凭据、原始指令、执行器地址或通用 API 客户端。面板停用后仍可人工评审。项目策略关闭辅助评审时，停止新的机器访问与申请。已下发的执行可能在隔离主机上持续到下一次心跳失败，过期清理保持运行。

沿用[现有执行器](../../../apps/runner/worker.ts)、[官方 SDK 适配器](../../../apps/runner/sdk.ts)及[严格执行协议](../../../packages/contracts/runner.ts)。仅开放官方 [Codex SDK](https://github.com/openai/codex/tree/main/sdk/typescript) 和 [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript)。可选执行器需独立 Node 环境、经核查的代码检出和受限操作系统环境。Go 服务与浏览器均不接触模型密钥。仅依赖 SDK 设置和路径检查无法隔离不受信任的仓库。应使用独立低权限主机，隔离凭据，限制网络出口，仅挂载审核过的仓库，关闭差异共享。不提供其他模型调用通道。

## 接口约定

每项目独立配置机器令牌、引擎白名单和每日启动上限，默认关闭。`GET /api/runners/{project}/check` 只读取策略。沿用原协议的 `poll`、`heartbeat` 和 `finish` POST，严格校验字段，请求体上限 512 KiB。空轮询返回 JSON null。只给本项目分配 `reviewer` 角色，拒绝明确声明写权限的配置。原执行器不带审核文件时可省略 readOnly，建议使用明确启用 readOnly 的审核文件。

`run.queue` 和 `run.cancel` 复用宿主的命令事务、幂等和审计。开发、评审、管理员可在设计评审或代码评审阶段申请，提交时检查版本，认领时再次校验分配、成员权限、引擎策略与额度。申请人和管理员可取消。执行中的取消在心跳时通知执行器，迟到的成功回执不能覆盖取消。建议不自动采纳，不能代替人工审批或触发部署。

## 协调与隐私

用 [PostgreSQL 行锁](https://www.postgresql.org/docs/current/explicit-locking.html)按项目串行执行调度短事务，通过[部分唯一索引](https://www.postgresql.org/docs/current/indexes-partial.html)限制每条需求仅有一个活跃申请，每个项目仅有一个已领取的执行。申请入队和人工编辑前锁定需求，机器认领读取需求版本时不获取冲突的需求锁。即使面板或机器凭据停用，人工编辑也会核对活跃执行。不同项目可并发。

使用数据库时钟。以 UTC 自然日预留启动额度，每次实际领取均计入，含失败尝试。队列最多等待 20 项、每项 15 分钟。执行器在线有效期 40 秒。租约有效期 45 秒，在线标志到期但租约仍有效时禁止其他实例接替。只存租约摘要。执行器通常每 4 秒心跳，最多续期到启动后一小时。定时和轮询时清理过期运行，返回中断审计事件，可能产生费用的任务不自动重发。

仅在认领时从有界需求字段构建提示词，领取或执行结束后清空补充说明。严格校验评审结果和工作区检查点格式。忽略工具原文，最多保留 100 条固定的进度标签。不保留文件列表、差异、令牌统计、检查点或完整提示词。仅当前评审人、管理员及仍有申请权限的本人可查看评审建议和进度。所有建议均以不可信纯文本呈现。每条需求最多返回最近十次执行。审计只带标识和受控标签。

## 验证

在独立 PostgreSQL schema 下用多个并发客户端验证竞争、取消、失效租约、预算、过期、脱敏和授权。用临时本地 Git 仓库和假凭据执行 `worker:probe` 检查原协议兼容性。用模拟轮询及完成回执覆盖两种引擎标识，不启动 SDK 对话，不发起付费调用。

## 可替换的评审面板

[交互状态原型](../../../prototype/delivery/cluster-review.html)放在概览的需求信息下方。使用宿主浅色、深色、键盘焦点及纯文本换行。面板显示阶段、在线引擎、UTC 当日剩余次数、版本和最近建议。仅在主动点击并确认可能的费用和资料范围后才提交，不自动重试。空闲时手动刷新，执行中短轮询，离开概览或切换需求后清除旧结果。读取失败提供重试，执行器离线仍可人工评审。

插件申请 `workspace.read` 和 `review.assist`。运营方为项目配置独立 runner，再由管理员安装授权，两者均就绪才能读取和发起评审。停用最后一个具备此权限的插件前，先完成或取消进行中的评审。通用宿主只暴露当前需求的评审命令与视图。授权控制平台接口，同源的 JavaScript 仍需运营方审查。配置与模型密钥不能放入插件清单。

## 启用步骤

1. 在每个 Go API 副本的同一份项目策略里加入 `"runner":{"key":"VO_REVIEW_RUNNER","engines":["codex","claude"],"dailyLimit":5}`。仅保留已获批准的引擎。项目 ID 使用 2 至 12 位大写字母或数字，以字母开头。通过独立密钥管理给 API 的 `VO_REVIEW_RUNNER` 注入至少 32 字符的随机项目令牌。它与登录、收件、投递及模型凭据各自独立。Compose 还需在 api 的 environment 显式映射该变量。不要交给事件投递进程。
2. 在隔离主机上使用相同版本代码和 Node.js 22.18+。沿用[执行器设置](../../guides/workflow.zh-CN.md)的 `VIBEONE_ORIGIN`、`VIBEONE_PROJECT`、`VIBEONE_REPOSITORY`、`VIBEONE_CHECKOUTS`，用 `VIBEONE_RUNNER_TOKEN_FILE` 挂载该项目令牌，按授权单独挂载 `OPENAI_API_KEY_FILE` 或 `ANTHROPIC_API_KEY_FILE`。保持 `VIBEONE_SHARE_DIFF=0`。运行 `npm ci --workspace=@vibeone/runner --omit=dev --ignore-scripts` 和 `npm run worker:probe`。检查来源、项目和只读策略。获准执行任务并认可费用后，运行 `npm run worker`。
3. 在运维端按[部署指南](../../guides/cluster-deploy.zh-CN.md)上架 `examples/cluster-plugins/review-assist`，项目管理员打开插件中心，检查权限并安装。进入一条已送交方案或代码评审的需求，在概览选择引擎并确认。核对返回建议、代码版本和审计记录，再由独立人员作出审批决定。下线前先结束或取消任务，停用插件，停止专用执行器并轮换令牌。
