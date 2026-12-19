# 单个 Linux 挂载点的容量检查

主机能响应 HTTP、内存也充足，但写满的数据盘会阻止新订单落库。运维人员可在现有 `node` 资源中指定一个 Linux 挂载点，让定时巡检和发布观察使用同一读取逻辑。inode 是保存文件元数据的索引节点。磁盘字节还有余量时，inode 也可能已耗尽。

## 参考与取舍

- 参考 [Node Exporter 指南](https://prometheus.io/docs/guides/node-exporter/)和[采集器实现](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/collector.go)。通过固定连接直接读取指标。联合检查须确认 `meminfo` 和 `filesystem` 均采集成功。

- [Linux 采集器](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/filesystem_linux.go)使用 [statfs](https://man7.org/linux/man-pages/man2/statfs.2.html)。通过 `avail_bytes` 排除特权进程预留空间。参考 [node mixin](https://github.com/prometheus/node_exporter/blob/master/docs/node-mixin/alerts/alerts.libsonnet)，分别计算可用字节占总容量的比例和空闲 inode 占总数的比例。此检查用于需写入的卷，只读时判为异常。

- [Prometheus 文本格式](https://prometheus.io/docs/instrumenting/exposition_formats/)定义转义、毫秒时间戳和时间序列唯一性。兼容[三种文件系统标签](https://github.com/prometheus/node_exporter/blob/v1.5.0/collector/filesystem_common.go)与[增加设备错误标签的版本](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/filesystem_common.go)。禁止拼接不同挂载点或设备的数据。

## 契约与失败处理

1. 未配置 `capacity` 时，保留现有内存下限 5% 和已核对方案的格式。启用挂载点时，`capacity` 中须填写 `mountpoint`、`minMemoryPercent`、`minSpacePercent`、`minInodesPercent`。三个下限均为 1 至 100 的整数。允许 `/` 或最多 256 个字符的绝对路径，路径各段逐字匹配。拒绝点路径段、模式、控制字符、重复分隔符、地址查询参数和片段。其他挂载点另建资源。路径仅与标签比较，不访问主机文件系统、不做发现、不新增代理、命令或凭据。

2. 使用已配置的 HTTPS 或回环地址，以及可选的主机 Bearer 凭据引用。拒绝请求覆盖和重定向。单次 GET 请求 Prometheus 文本 0.0.4 并要求跳过缓存，上限 7 秒、解压后 4 MiB。联合检查要求完整 HTTP 200，Date 与当前时刻相差不超过 30 秒，Age 不得为正，显式时间戳须新鲜。忽略无关指标。每个选中指标只能有一个样本，文件系统各项标签须完全一致。限制解析规模，容量和 inode 只接受非负安全整数及合理总量。

3. 采集器缺失或失败、挂载点缺失或不唯一、设备采集错误、无效数值、总量为零、过时或不完整的返回均为未知，并显示简短原因。数据完整时，任意低于下限或挂载点只读即为异常。等于下限通过。使用整数比值并向下取整至基点，每个基点等于 0.01 个百分点。检查、事件、事故和证据输出均不含地址、路径、设备名、上游正文或凭据。方案和主机配置包含目标信息，须由运维人员妥善保管。

4. 复用[定时巡检](monitor.zh-CN.md)的连续失败和恢复机制。定时结果不能作为发布证据。须对当前发布尝试和资源版本取得新鲜的手动成功结果，且三个下限均匹配。联合检查只在现有完整性摘要覆盖的交付快照中增加可写状态、实测基点与下限。生产环境仍须独立 HTTP 业务验收。变更目标或下限会使现有读数失效。

## 界面与实现前验证

在接入配置 → 基础设施保留 Node Exporter 卡片和原有资源字段。在指标地址下方提供检查范围，默认仅内存。选中内存和挂载点时显示必填挂载点和三个带单位的下限，初始值为 5、10、10。挂载点留给运维人员明确选择。滚动字段时保持底部操作可见。错误提示获得焦点，重试保留输入，切回仅内存时移除隐藏字段。已启用项标明检查范围。

复用资源行和状态标记，覆盖检查范围、未检查、检查中、健康、余量不足、只读、过期、未知。在已有结果和历史区域展示明确的百分比和下限。定时状态单独显示。独立原型用键盘验证、Esc 返回焦点和重试，覆盖明暗两种主题以及 1440、1280、390、320 像素。目检桌面和窄屏截图后再写功能。随后验证方案、严格协议样例、手动与定时检查、发布证据和隔离 Linux 采集器。

## 隔离协议验证

`a3b586c` 归档在临时 Debian 13 ARM64 上使用 Node 22.22.0、服务端生产依赖及 Debian `prometheus-node-exporter` 1.9.0 实测。根挂载点可写，可用内存 51.77%、可用空间 19.04%、空闲 inode 73.96%。五组演练均通过。分别将三项下限提高到 100% 即可触发异常，无需填盘。缺少挂载点、禁用文件系统采集器和采集进程停止均返回未知。旧内存检查可用，定时读取未产生手动证据，输出保持脱敏。只读、过期、响应格式错误及恢复流程另用回环测试覆盖。
