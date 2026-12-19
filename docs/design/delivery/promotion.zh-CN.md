# 同一构建逐环境验证

[Kargo 多阶段示例](https://github.com/akuity/kargo-advanced)在上游验证通过后允许进入下游。[GitHub 环境](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)逐环境审批，[Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/)评估观察结果。VibeOne 让同一构建依次通过多个环境，每步单独决策。

## 项目策略

可选 `promotionPath` 依次列出 2 至 6 个不同的已有环境编号。需配置 `quality` 并绑定已评审的[制品摘要](https://docs.docker.com/dhi/explore/security-concepts/digests/)。仅末项允许生产环境。省略时沿用单环境流程。每次计划记录路径、位置、前序计划编号及路径与检查定义的指纹。审批、下发、流水线投递和验证前复核。配置变化时暂停向前推进。可恢复原配置并核对，或在条件允许时按已有审批流程退回开发或回滚。

## 验证与返工

收到成功回执后，运维提交 `release.promote`，说明验证结论和预期下一环境。按最终交付条件核对未恢复事件及属于本次尝试的最新检查。保存检查、操作人和时间，释放本环境，需求回到待发布。这一步不会下发部署。下一环境需要独立计划、回退制品、审批、尝试和观察记录。只有最后的 `release.close` 生成档案，包含各环境计划、构建、检查和验证历史。

计划被退回或部署失败后，沿用同一构建的重试仍在原环境。退回开发或成功回滚后重新构建与评审，从首个环境开始。回滚仅作用于当前部署。已验证的环境保留历史记录，后续运行由该环境自行管理。

## 页面与验证

发布与运维工具条下按序列出当前、待验证与已通过环境。名称换行，当前位置用 `aria-current` 并为图标配文字。计划锁定目标和构建。到末站前将「确认交付」替换为「通过本环境」，提示下一步需独立审批。沿用详情页与弹窗的加载、重试、空状态及错误处理。实现前在 `#promotion` 测双主题、长名称、320 至 1260 像素、键盘返回、缺证据、策略变化和最终完成。服务端测试越级、过期结果、退回、重启、回执隔离及路径变更。
