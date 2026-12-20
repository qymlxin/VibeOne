# 资源依赖与发布影响

收到数据库告警时，需要在同一界面找到依赖它的应用、网关、负责人及对应发布检查。参考 [Backstage 的 dependsOn 和 dependencyOf](https://backstage.io/docs/features/software-catalog/well-known-relations/#dependson-and-dependencyof) 显式声明关系，借鉴 [Grafana 节点图](https://grafana.com/docs/grafana/latest/visualizations/panels-visualizations/visualizations/node-graph/)逐点查看邻接节点。参照 [Argo CD 健康评估](https://argo-cd.readthedocs.io/en/stable/operator-manual/health/)区分各自健康状态。只提示可能影响的范围，不推断故障或因果。

复用接入方案的核对流程。按项目选填 dependencies，每项用 id 指定已有使用方，dependsOn 填 1 至 50 个不重复的已登记资源编号。每项目最多 500 个使用方，拒绝重复、悬空引用与自依赖，保留真实环路与跨环境共享设施。禁止按名称、地址或负责人推断。关系无需凭据，不改变探测版本、权限、审批、实际网关路由和发布判定。

从资源目录或指定资源进入，显示直接依赖、当前资源与直接使用方，标明名称、类型、环境、负责人。区分近期手动检查和定时巡检，明确过期、暂停、未知和未检查。选择邻居后变更地址，允许浏览器返回。沿反向边广度优先遍历，按资源编号去重。每个可能受影响的发布环境只展示一次，列出从某项必需检查到当前资源的一条确定性最短路径。可继续查看发布需求、资源检查或巡检事件。所有使用方分页查看，不枚举全部路径。

原型验证明暗主题、320 至 1440 像素、无关系、无资源、环形、失效链接、长名称和键盘浏览。再检查权限、替换和删除、主机启用、快照、最短路径、长环、手动检查过期及无后台操作。
