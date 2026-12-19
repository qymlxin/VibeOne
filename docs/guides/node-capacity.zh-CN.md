# 检查 Linux 内存与可写卷

[English](node-capacity.md) · [设计](../design/delivery/node-capacity.zh-CN.md) · [接入配置](connections.zh-CN.md) · [运维](operations.zh-CN.md)

可写数据卷需要空闲空间和可用 inode。inode 是创建文件所需的元数据索引节点。每个已授权的 Linux 挂载点登记一个 `node` 资源。服务仅读取指标，不执行 `df`、打开挂载目录或创建文件。挂载可写标记无法验证应用权限、配额、实际写入及更换后磁盘的身份。生产环境仍须有独立的 [HTTP 业务检查](business-checks.zh-CN.md)。

## 1. 选择指标源

在 [Node Exporter](https://github.com/prometheus/node_exporter) 启用 `meminfo` 和 `filesystem`。指标端点须固定到一台主机。共享负载均衡地址和联合指标源可能使被检查的机器发生变化。若采集器运行在容器中，请与基础设施团队核对主机根目录映射和 `--path.rootfs`。确认实际的 `mountpoint` 标签。若数据目录位于 `/` 且没有单独挂载，应填写 `/`。

使用受信证书的 HTTPS，或工作台自身回环接口上的 HTTP。工作台容器拥有独立的回环地址。限制入口仅供监控网络访问。仅当端点或其反向代理支持时启用专用只读 Bearer 令牌。[Exporter Toolkit](https://github.com/prometheus/exporter-toolkit/blob/master/docs/web-configuration.md) 还支持 Basic 认证，当前读取器没有 Basic 模式。不得在 URL 中写入凭据。关闭响应缓存并保持两端时钟同步。

## 2. 选择范围和阈值

在**集成与插件 → 配置接入 → 基础设施 → Node Exporter** 中输入资源编号、名称、环境、负责人和固定指标地址。勾选**同时检查一个可写挂载点**。填写 `/` 或不超过 256 个字符的绝对挂载路径。路径段可用字母、数字、组合标记、`.`、`_`、`+` 和 `-`。不允许通配符、空格、点路径段、末尾斜杠或连续分隔符。指标地址不得含查询、片段、跳转或编码路径。

三个下限均为 1 至 100 的整数，表单初值为可用内存 5%、可用磁盘 10%、空闲 inode 10%。等于下限通过，显示时向下取整。磁盘使用 `node_filesystem_avail_bytes`，扣除特权进程预留的空间。下面是直接写入 `projects[].resources` 的等效资源。`bearer` 表示凭据文件引用，只有已授权且无需令牌的端点才能省略。

```json
{
  "id": "orders-volume",
  "type": "node",
  "name": "Orders root volume",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://node.example/metrics",
  "bearer": "ORDERS_HOST_READ",
  "capacity": {
    "mountpoint": "/",
    "minMemoryPercent": 5,
    "minSpacePercent": 10,
    "minInodesPercent": 10
  }
}
```

旧 `node` 资源未配置 `capacity` 时，以及先前已核对的旧方案，均保留仅内存 5% 的规则。替换相同编号即可启用挂载点检查。重新填写地址、挂载点和所需下限，核对凭据。替换已启用联合检查的资源时，默认保留原检查范围。若要退回仅内存，请明确取消勾选。替换已启用联合检查的资源时，省略该选项的方案文件会被拒绝。

## 3. 试算、启用与回滚

演练时选择**为新项目配置**并输入 `HOST`，导入[示例方案](../../deploy/examples/node-capacity.connections.json)，核对新增的五项配置，分别为 HTTP 业务检查、根卷、定时巡检、资源依赖和手动演练环境。使用已安装依赖的临时主机和全新私有目录进行试算。

```sh
D=.vibeone/host-review
F=deploy/examples/node-capacity.connections.json
npm run -s instance:init -- --project HOST --dir "$D" --name Host --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

预期有两个目标、一个待提供的运维凭据，无配置问题。正式使用前更换示例地址。下载方案、主机输出、配置和启用历史都可能包含授权路径及目标地址，请妥善保管。检查 `previousDestinations`、`destinations` 和 `policies` 中的挂载点、下限及资源版本。凭据私有文件使用 `missing` 指定的名称。实际实例按[离线启用与回滚](connections.zh-CN.md)完成备份、停服、再次试算、确认、重启及 `/readyz` 检查。配置回滚只恢复接入设置，不操作磁盘或已部署的应用。

## 4. 查看结果

打开**资源目录**，筛选 **Node Exporter** 后选择**立即检查**。管理员、运维、评审和开发人员可执行，查看者可查阅历史。对应的认证接口 `POST /api/projects/HOST/probes/orders-volume` 不接收查询参数或覆盖字段。

| 状态 | 含义 | 后续操作 |
| --- | --- | --- |
| 健康 | 两个采集器均成功，单一挂载点标记为可写，三个指标都达到下限。 | 另行核实业务响应。 |
| 异常 | 至少一项低于下限，或挂载点只读。 | 与主机负责人核对空间增长、配额、inode 使用及文件系统状态。 |
| 未知 | 目标缺失或不唯一、设备或采集器失败、无法验证新鲜度或响应不完整。 | 核查采集器访问、挂载标签、设备错误、支持的计数和时钟。 |
| 已过期 | 上次手动健康结果已超过十分钟。 | 在验收前重新检查。 |

联合检查请求 [Prometheus 文本 0.0.4](https://prometheus.io/docs/instrumenting/exposition_formats/)，时限七秒，解压后最多 4 MiB。响应必须完整返回 HTTP 200，`Date` 合法且与当前时间相差不超过 30 秒，`Age` 不得为正。显式毫秒时间戳同样须在 30 秒内。最多 65,536 行，受检指标每行最多 16,384 个字符。代理若伪造新鲜的 Date，可能掩盖过期数据。请使用可信直连源。

检查 `node_scrape_collector_success` 的 `meminfo` 与 `filesystem` 两项，以及 `node_memory_MemAvailable_bytes` 和 `node_memory_MemTotal_bytes`。指定挂载点的 `node_filesystem_size_bytes`、`node_filesystem_avail_bytes`、`node_filesystem_files`、`node_filesystem_files_free`、`node_filesystem_readonly`、`node_filesystem_device_error` 必须具有一致的 `device` 与 `fstype` 标签。可选 `device_error` 标签须为空。缺失或重复指标、总量为零、超过安全整数上限 9,007,199,254,740,991 或标签不一致均为未知。无法提供 inode 总量的文件系统不适用此联合策略。

## 5. 巡检、观察与复验

用相同资源编号添加**定时巡检**。示例每分钟检查一次，连续三次异常或未知后创建一个事件，连续两次健康后恢复。定时结果不能充当手动观察证据。将资源编号加入环境检查清单，即可设为发布观察必检项。部署成功回执及相关事件恢复后须重新取得手动健康结果，且要匹配当前发布尝试、资源定义及策略。修改目标或阈值会使旧结果失效。

交付快照保存资源版本、三个整数百分比下限、以基点表示的 `memoryBp`、`spaceBp`、`inodesBp` 实测值以及 `writable: true`。基点数除以 100 即为显示的百分比。检查摘要、事件及交付证据不含设备名、挂载路径、端点详情或原始指标。资源名称对成员可见，避免在名称中写入这些详情。

在临时 Linux 主机上将 `prometheus-node-exporter` 1.9 加入 PATH，安装服务端依赖，确认根挂载点可写且三项余量均介于 1% 和 100% 之间，执行下列命令。若程序名为 `node_exporter`，省略最后一个参数。

```sh
node --experimental-strip-types scripts/node-capacity-lab.ts prometheus-node-exporter
```

演练在回环地址启动两个临时采集器，仅检查根挂载点，结束后停止两者。通过提高下限触发异常，无需消耗磁盘空间或修改挂载选项。隔离 Debian 13 ARM64、Node 22.22.0 和 `prometheus-node-exporter` 1.9.0 上的五组检查均已通过。[验证记录](../design/delivery/node-capacity.zh-CN.md)分别说明 Linux 实测与模拟边界用例。
