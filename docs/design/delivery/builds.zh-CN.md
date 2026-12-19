# 从任务到发布的可信构建

[CDEvents 0.5.0](https://github.com/cdevents/spec/blob/v0.5.0/schemas/buildfinished.json) 定义构建完成和制品标识，[CloudEvents 绑定](https://github.com/cdevents/spec/blob/v0.5.0/cloudevents-binding.md) 传递同一组事件元数据。[GitHub Checks](https://docs.github.com/en/rest/checks/runs) 将检查结果关联到具体提交。实现明确限定的 CDEvents 子集，通过 customData 扩展项目检查信息。服务无需 CI 管理或仓库凭据。

## 决策边界

项目可要求构建证据，固定来源、包名、必需检查和独立机器凭据。任务完成后由可信 CI 作业上报指定需求版本的最终汇总。要求完整提交标识、含 SHA-256 摘要的 OCI Package URL 和各检查结果。CloudEvents 属性与载荷需一致。按来源与事件号去重。拒绝冲突重放、仍有执行、项目不符和过期版本。

代码送审要求该版本最近接收的构建报告通过，随送审冻结，后续报告不能改写。发布只能指定同一制品。未启用策略的项目保留手工证据路径。评审人可在下发前说明原因并退回开发。回滚与返工使当前证据失效，历史仍可回查。

## 界面验证

在任务、评审和发布预览复用紧凑证据区。显示待上报版本、构建链接、完整摘要、短提交号、通过或缺失的检查及阻塞原因。文字配图标，手机长标识换行，计划中制品只读。原型 #build 覆盖缺失、失败、通过、冻结目标、退回开发和双主题。
