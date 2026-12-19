# 用连续 Prometheus 样本验证发布

[English](prometheus-window.md) · [设计](../design/delivery/prometheus-window.zh-CN.md) · [接入方案](connections.zh-CN.md) · [运维](operations.zh-CN.md)

服务可能短暂跌破阈值，在运维人员检查前已恢复。连续检查核对固定时段内的每个原始数值样本，并检测采样缺口。每个生产目标仍须配置独立的 [HTTP 业务检查](business-checks.zh-CN.md)。

## 1. 选定指标

与监控团队一起在 Prometheus 核对指标和标签。一条序列由一个指标和一组唯一标签构成。示例中的 `up{job="orders",environment="stage"}` 选中两个副本，要求每个点的值保持为 1。这能证明 Prometheus 可以抓取两个目标。业务交易结果需独立核实。

通过 [Prometheus 瞬时查询 API](https://prometheus.io/docs/prometheus/latest/querying/api/)执行范围选择器以取得底层样本。按步长求值可能在[回溯期](https://prometheus.io/docs/prometheus/latest/querying/basics/)复用旧点。若需计算错误率，请先创建受信的[记录规则](https://prometheus.io/docs/prometheus/latest/configuration/recording_rules/)，然后检查其输出指标。记录规则只能证明自身输出的覆盖情况，底层抓取健康度应另行监测。

仅凭数量不能确认多次检查选中了同一批副本。若必须核实身份，为每个精确实例标签建立一项资源，将**预期序列数**设为 1。滚动更新可能暂时增加序列，保留检查直至旧样本离开窗口，也可使用适当聚合的稳定记录规则并独立检查抓取状态。

## 2. 配置固定来源

项目管理员进入**集成与插件 → 配置接入 → 基础设施 → Prometheus**，填写编号、显示名称、环境、负责人和服务基址。使用受信 HTTPS 或工作台自身回环接口上的 HTTP。可含已授权的代理前缀，省略 `/api/v1/query`、凭据、查询参数、片段及编码路径。禁用响应缓存，保持时钟同步。需要鉴权时，在主机私有文件中提供专用只读 Bearer 凭据。

勾选**连续窗口验收**。填写单个指标名及 1 至 8 行精确标签，每行一个 `名称=值`，名称唯一。请勿填写通配符、正则、空格、引号、运算符、个人信息或密钥。设置时长、最大采样间隔、序列数和阈值。下列 `projects[].resources` 条目对应 [WATCH 示例](../../deploy/examples/prometheus-window.connections.json)。`bearer` 引用文件，切勿填写令牌原文。

```json
{
  "id": "orders-up",
  "type": "prometheus",
  "name": "Orders service health",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://metrics.example",
  "bearer": "ORDERS_PROM_READ",
  "window": {
    "metric": "up",
    "labels": [
      {
        "name": "job",
        "value": "orders"
      },
      {
        "name": "environment",
        "value": "stage"
      }
    ],
    "seconds": 300,
    "maxGapSeconds": 45,
    "expectedSeries": 2
  },
  "operator": "gte",
  "threshold": 1
}
```

窗口为 15 至 3600 秒。最大采样间隔为 3 至 300 秒，最多为窗口的三分之一。预期序列数为 1 至 32。请预留抓取抖动和网络耗时。间隔核对包括窗口两端及各序列最后一个点的年龄。每条至少 `ceil(seconds / maxGapSeconds)` 个样本，本例为 7 个。总量最多 16,384 个。每 15 秒抓取一次时，五分钟内每条通常约有 20 个点。

旧配置保留 `query` 和瞬时 GET 行为，支持单个标量或非空向量，检查求值时间是否新鲜。服务端可能复用旧点。瞬时表达式出现在查询参数中，请限制代理访问日志。升级时替换同一编号的资源，明确勾选连续窗口，重新填写私有字段。取消勾选并提供审核过的 PromQL 可恢复瞬时模式。方案不能混用两种模式，也不能静默取消已有连续检查。

## 3. 核对、启用与回退

演练时选择**为新项目配置**，输入 `WATCH`，导入示例并核对五项新增内容，包括 HTTP 业务检查、双序列窗口、定时巡检、资源依赖和手动演练环境。在已安装依赖的临时主机上使用新的私有目录。

```sh
D=.vibeone/watch-review
F=deploy/examples/prometheus-window.connections.json
npm run -s instance:init -- --project WATCH --dir "$D" --name Watch --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

预期显示两个目标，缺一份运维凭据，无问题。核对地址、私有方案中的精确选择器和主机核对结果中的 `selectorDigest`、窗口、比较方式及阈值。实际使用前替换示例地址。下载的方案、主机输出和启用历史可能包含私有信息，请限制访问。真实实例按[离线启用和回退](connections.zh-CN.md)操作，包括私有凭据文件、备份、停服、重新核对、确认、重启和 `/readyz`。配置回退仅恢复接入设置，业务流量及监控数据保持原状。

## 4. 处理检查结果

在**资源目录**筛选 Prometheus，点击**立即检查**。管理员、运维、评审及开发人员可以执行检查，只读成员可查看结果。等价的已认证 `POST /api/projects/WATCH/probes/orders-up` 接收空对象，禁止覆盖字段和查询参数。连续检查向批准来源的 `/api/v1/query` 发一次表单 POST，提交构造的选择器、向下取整到秒的求值时刻和 `timeout=5s`。全程限七秒，解码后正文最多 4 MiB。

| 状态 | 如何处理 |
| --- | --- |
| 健康 | 预期序列全部覆盖。`gte` 下最低值达标，`lte` 下最高值达标。 |
| 异常 | 有有效样本越界。检查对应时段的指标及事件记录。后续恢复不会抹去越界记录。 |
| 未知 | 核查权限、时钟、数据新鲜度及完整性、标签、样本数、缺口、重复、类型混杂、接口警告和上限。要求 HTTP 200 完整 JSON、30 秒内有效的 `Date` 及未携带 `Age` 或 `Age` 为 0。 |
| 已过期 | 上次手动成功已超过窗口长度或十分钟，以较短者为准。请重新检查。 |

用相同资源编号添加**定时巡检**。示例中连续三次异常或未知开启事件，连续两次健康后恢复。巡检每分钟执行一次，五分钟窗口会重叠，短暂越界将在移出窗口后消失。定时结果不能作为交付凭证。

## 5. 验证发布并复验

在发布审批前将资源加入环境检查项。完整窗口须始于最后一次部署回执、事件恢复和补充审批之后。若 12:00:00.500 UTC 收到回执，之后没有恢复或审批，五分钟窗口最早在 12:05:01 UTC 可用。在**上线观察项**查看最早复查时间。到时手动检查再确认交付。等待期间的健康结果可能包含变更前数据，仍可申请回滚。修改策略或地址会使旧样本失效。

交付档案包含资源版本、窗口结束时间、策略限制、样本数、实测最大间隔和最差值。结果、审计及交付证据排除服务地址、选择器、标签、凭据和响应正文。请勿把这些信息写入可见名称、人工备注、上游访问日志或错误详情。

在临时环境安装服务端依赖，将 `prometheus` 加入 PATH 后执行下列命令。演练启动回环采集端和独立的临时 Prometheus 数据目录，等候 17 次抓取，随后关闭两端并清理数据。

```sh
node --experimental-strip-types scripts/prometheus-window-lab.ts
```

隔离 Debian 13 ARM64、Prometheus 2.53.3 与 Node 22.22.0 上五组全部通过。15 秒窗口读取两条序列的 30 个样本，识别了瞬时恢复后的短暂跌落、采集缺口、序列停止、数量变化和服务停止。定时结果隔离及脱敏也已验证。
