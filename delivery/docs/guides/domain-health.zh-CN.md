# 巡检网关证书和 DNS 记录

[English](domain-health.md) · [接入配置](connections.zh-CN.md) · [运维](operations.zh-CN.md) · [流量策略](gateway-routes.zh-CN.md) · [设计](../design/delivery/domain-health.zh-CN.md)

从工作台所在主机检查用户实际访问的域名。TLS（传输层安全协议）资源核对身份、信任链及续期余量。DNS（域名系统）资源比对当前解析结果与已批准的记录集合。请保留独立的 HTTP 业务检查。域名及证书都正常也无法确认路由及各后端均可用。

## 1. 离线试算

在「集成与插件 → 配置接入 → 为新项目配置」填写项目编号 `EDGE`，选择「导入方案」，载入[示例文件](../../deploy/examples/domain-health.connections.json)，点击「核对方案」。共七项新增，包含 HTTP、TLS、DNS、两条巡检规则、一条资源依赖和一个手动演练环境。无需服务凭据，试算不会连接网关。

安装依赖后，在交付模块根目录（`delivery/`）用**新目录**执行以下命令。本机会创建带管理员凭据的私有实例，并试算示例方案。预期显示三个目标，无缺失凭据或冲突。仅演练时执行到此即可。实际使用前先替换方案中的保留域名和示例地址。

```sh
D=.vibeone/edge-review
F=deploy/examples/domain-health.connections.json
npm run -s instance:init -- --project EDGE --dir "$D" --name Gateway --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## 2. 绑定实际检查项

以当前项目管理员身份选择「基础设施 → TLS 证书」和「DNS 记录」。每项检查填写稳定的资源编号、名称、负责人、环境及已授权域名。每次只填一个完整 ASCII 域名，至少两段，最后一段以字母开头。国际化域名使用转换后的 ASCII 名称。系统统一大小写并去掉单个末尾圆点。不要填写协议、端口、路径、IP 字面量或通配符。不能指定私钥、自定义解析器、命令或替代校验身份。

| 检查 | 配置与判断 |
| --- | --- |
| `tls` | `minDays` 可设为 1 至 365 天，默认 30 天。固定对 443 端口进行一次 TLS 1.2 以上握手，证书需受信且匹配域名。取已验证的终端和可读取中间证书的最早到期时间，排除自签名的颁发根证书。按完整的 24 小时计，恰好达标可通过。不发送 HTTP 数据。 |
| `dns` | `record` 选择 `A`、`AAAA` 或 `CNAME`。预期值每行一项或用英文逗号分隔。按照所选类型填写 1 至 16 个互异 IPv4 或 IPv6 地址，别名只填一个不同于查询名的目标域名。忽略返回顺序和重复项，等价的 IPv6 写法视为相同。多出或缺少任何一项均为异常。 |

已有项目也可以在配置文件的 `resources` 中添加以下两项。此处 `expected` 使用 JSON 数组，`minDays` 使用数字。参见[完整配置](../../deploy/examples/project.json)。

```json
[
  {"type":"tls","id":"orders-tls","name":"Gateway certificate","environment":"live","owner":"Operations","host":"orders.example","minDays":30},
  {"type":"dns","id":"orders-dns","name":"Gateway addresses","environment":"live","owner":"Operations","host":"orders.example","record":"A","expected":["192.0.2.10","192.0.2.11"]}
]
```

工作台使用 [Node 默认信任库](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlsgetcacertificatestype)及系统信任根。使用企业证书颁发机构时，将批准的公开 PEM 文件只读挂载到工作台，在服务环境设置 `NODE_EXTRA_CA_CERTS`，变更后重启。这会影响整个进程。保持服务时钟同步。TLS 只抽查一次连接，不提供客户端证书认证，也不会主动拉取吊销数据。

DNS 使用 [Node 解析器](https://nodejs.org/api/dns.html#class-dnsresolver)，查询工作台主机或容器已配置的 DNS 服务器。核查该网络的缓存及内外网差异。主机 hosts 文件可能单独影响 TLS 连接。内容分发网络（CDN）若轮换返回部分地址，全量核对会失败，适合时可改为核对稳定别名。单个位置的采样不能证明全球传播完成。内部域名可指向私有地址，请在网络层限制出站范围和解析器访问。

## 3. 启用与观察

1. 在「定时巡检」按资源编号逐项配置规则。示例每小时检查证书，连续两次失败触发事件。DNS 每五分钟检查一次，连续三次失败触发事件。异常和未知均计入失败次数。两项均需连续两次健康才恢复。资源目录的「巡检详情」可查看最近 24 次结果、原因、恢复和维护选项。

2. 需要约束晋级或交付时，将两个编号加入 `environments[].checks`，保留同环境的 HTTP 就绪检查。受管部署仍须有独立业务检查。只配置巡检或依赖关系不会自动加入上线观察。替换环境会重写整项配置，启用前请核对原有检查项、发布设置及签名凭据。

3. 按[启用与回退流程](connections.zh-CN.md)在主机核对 `destinations`、`previousDestinations` 和 `policies`。将私有方案中的预期地址与批准的 DNS 变更逐一核对。命令行显示预期数量和摘要。限制方案、启用历史和主机输出的访问。配置回退仅恢复 VibeOne 设置，证书续期或 DNS 回退由授权的外部系统处理。

4. 启用后打开「资源目录 → 立即检查」。运维、开发、评审和项目管理员可按已登记的资源编号发起检查。手动接口 `POST /api/projects/EDGE/probes/orders-tls` 或 `.../orders-dns` 接受空正文或 `{}`，不接受查询参数，无法覆盖目的地址。

## 4. 处理检查结果

| 结果 | 后续处理 |
| --- | --- |
| 健康 | 核对续期余量、UTC 到期时间或记录匹配数，同时验证业务请求。 |
| 异常 | 证书过期或余量不足需续期。核对域名、对端证书链及信任根。遇到域名或记录缺失、记录数量变化，先与 DNS 管理员核对获批记录再更新预期。 |
| 未知 | 五秒超时、连接失败、解析器故障或应答不可读均无法形成可信证据。检查工作台网络、信任配置及 DNS 服务后重试。 |

发布需要在成功回执及关联事件恢复之后重新取得健康的**手动**结果。十分钟内确认，并确保余量仍达标。新的发布尝试、绑定变更、后续异常或未知均须重新核验。交付档案 `observations[].domain` 保留资源版本摘要及证书有效期信息，或 DNS 匹配数与类型。检查不会将域名、原始应答、证书正文或底层错误写入这项证据。用户填写的资源编号也应避免敏感内容。

## 隔离验证

在已安装依赖、`PATH` 包含 OpenSSL 的开发仓库中执行以下命令。测试生成临时证书，使用回环 TLS 与 DNS 服务，覆盖失败、超时、发布恢复并清理临时文件。OpenSSL 只用于生成测试材料。运行中的服务使用 Node 标准 API。

```sh
node --experimental-strip-types --test tests/domain-*.test.ts
```
