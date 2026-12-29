# VibeOne 0.3.1 · 研发交接与未完成清单

[English](handoff-0.3.1.md) · [试用演示](walkthrough.zh-CN.md) · [发行范围](release-0.3.zh-CN.md) · [实测与摘要](release-0.3-verification.zh-CN.md) · [项目记忆](https://github.com/qymlxin/VibeOne/blob/v0.4.0/MEMORY.zh-CN.md)

**2026 年 12 月 20 日交接结论（北京时间）**　0.3.1 可供单家公司开展受控私有试点。正式分发、付费模型验收和客户签收尚未完成。暂停使用 0.3.0 镜像对外生产分发，旧基础镜像的全局 npm 工具链含命中公开公告范围的依赖。0.3.1 服务镜像已移除该工具链。

## 使用哪个版本

| 用途 | 版本和核对依据 |
| --- | --- |
| 产品 | `9e6d190a280d79cc30179e3733d76f4d839d325b`。按目标机器选一份 `VibeOne-0.3.1-linux-{amd64,arm64}.tar.gz`。按[核验记录](release-0.3-verification.zh-CN.md)对照独立取得的完整提交及两种摘要。本地归档尚未签发。 |
| 离线接收 | `VibeOne-0.3.1-verification.tar.gz` 的工具版本为 `1787b39`。先核对独立[附件摘要](pilot.zh-CN.md)，再按[接收说明](../../deploy/verification/README.zh-CN.md)操作。完整性、签名和签收分别核对。 |
| 演示 | 17 章录屏使用单独的样例库。交付包另含 `preview.html` 交互原型和 `install.html` 安装向导，均未携带客户凭据。 |
| 开发 | `feat/requirements-platform` 在已出包的产品提交之后继续增加离线核验、源码打包检查、[网关测量](capacity-0.3.zh-CN.md)、[组件声明核对](distribution-review.zh-CN.md)、测试和说明。开发用 Git 备份单独保管，勿作为客户交付包。 |

## 未完事项与关闭依据

负责人栏为职责建议。实际人员、客户实例、截止日、商务决策和原始证据编号仍需在发行方与客户的受控系统中登记。合成演练不能批准真实环境。

| 节点 | 负责方 | 仍需完成及取得的证据 |
| --- | --- | --- |
| 对外分发前 | 发行与安全负责人 | 复核产品及依赖的分发授权，尤其是镜像 6 个缺少声明的组件、执行器 SDK 随附文件和 66 个含自由名称的组件。按目标环境更新漏洞及声明审查，核准支持、留存、签发人和独立信任渠道。见[核对清单](distribution-review.zh-CN.md)。 |
| 接收真实业务信息前 | 集成与数据负责人 | 在获准沙箱为选定的[聊天与工单渠道](integration.zh-CN.md)实配租户，复测可见范围、签名、去重及对应来源支持的回复。独立[整理服务](intake-drafts.zh-CN.md)需核对脱敏、留存和费用上限。 |
| 付费编码前 | 研发负责人 | 核准专用账号、独立检出、各供应商限额和小范围实调。按[官方 SDK 验收](sdk-acceptance.zh-CN.md)逐一检查产物、取消、补丁、评审和真实用量。本轮未发起付费调用。 |
| 生产接流前 | 平台、身份与运维负责人 | 在目标原生架构验证企业登录与离职撤权、DNS、TLS、审计留存、指定入口、实际发布目标与健康信号。演练失败部署、回滚及[备份恢复](operations.zh-CN.md)，实测恢复用时和可容忍数据损失。AMD64 镜像实验采用模拟执行。 |
| 承诺容量前 | 性能与运维负责人 | 分别复测集中进入和持续到达。2.5 万条需求、48 并发经 Traefik 进入，三次复测工作台首轮 p95 仍为 3.75 至 3.80 秒。继续定位目标环境的连接处理与排队。优化时保留[27 次实测](capacity-0.3.zh-CN.md)的对照数据、完整性与隔离检查。 |
| 最终签收前 | 业务与独立评审负责人 | 按职责分离要求完整处理一条代表性需求。核对[现场 16 项验收](offline-acceptance.zh-CN.md)、约定排除项、实际负责人和期限。查阅原始证据及必要签名后再授权切换。 |

## 当前边界与后续研发

每家公司独立实例，使用一个本机 SQLite 写入进程。编码执行器和运维权限分开。当前运行界面为简体中文。共享多租户管理、多写存储、跨地域自动故障切换、订阅计费、商业授权服务、多语言运行界面和旧桌面数据自动迁移均尚未实现。根据具体客户方案单独确定优先级。切换前保留旧实例和经过演练的备份。

建议下一轮研发先处理实测首轮延迟。保持原工作负载，分段测量网关与应用排队，修改后复跑相同的验收。保留[原四横条标识](../../assets/brand/README.zh-CN.md)和[官方 SDK 边界](../design/delivery/product.zh-CN.md)。先调研和设计，页面变更先验证原型，每个小提交同步更新两份项目记忆。

## 交接前最后一次复核

固定出包的 0.3.1 产品通过 841 项 Node 和 193 项 Chrome 测试，解出源码后再次全部通过。增加研发工具的版本 `1f87578` 通过 847 项 Node 测试，无跳过项。用该提交制作并核验独立纯源码试用包，在新目录从本机离线缓存安装 390 个包，重建网页并通过全部 193 项 Chrome 测试。本次演练未替换两份供试点核验的安装包。应用、产品模块、品牌资源、原型、服务镜像构建文件和依赖锁均与出包提交相同。

已在本地复核离线安装与 16 项验收流程、Kustomize、Helm 3.22.2 和 4.3.3。六步集成演练覆盖四类来源、独立审批、签名请求及回执、跟进回链、11 条订阅事件、47 条审计记录和数据库重开。两份原始标识与基线一致。另复查本机演示的 21 个入口并实际打开版本对比。

## 内部开发备份

`VibeOne-development-0.3.1.bundle` 只保存共享历史 `2820a8a` 之后 `feat/requirements-platform` 分支上的增量，不可用于空仓库初始化，未经客户分发核准。不携带工作目录、已安装依赖、运行数据库或环境设置。请使用已经具备基线的独立克隆。先独立核实备份摘要，再执行 [Git bundle 核验](https://git-scm.com/docs/git-bundle)。下例导入新本地分支，不切换工作区，不访问 GitHub。

```sh
(
  set -eu
  : "${BUNDLE:?absolute path to the verified developer bundle}"
  git cat-file -e '2820a8af9041eb3c6ddf2d3756acb4a428cb9085^{commit}'
  git bundle verify "$BUNDLE"
  git bundle list-heads "$BUNDLE"
  if git show-ref --verify --quiet refs/heads/review-vibeone-031
  then
    exit 1
  fi
  git fetch --no-tags "$BUNDLE" \
    refs/heads/feat/requirements-platform:refs/heads/review-vibeone-031
  git rev-parse refs/heads/review-vibeone-031
)
```
