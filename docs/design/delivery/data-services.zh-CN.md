# 数据服务与链路的只读检查

## 共用发布与事件判断规则

沿用项目资源清单、所属环境、负责人、手动检查、定时巡检阈值和发布前复查。结果只保留简短健康摘要。超时、字段缺失、部分结果和认证错误均为未知，和不健康一样阻止发布。证据中不写入查询、凭据、地址、用户键、文档、链路片段或原始错误。

- 使用 [mysql2](https://github.com/sidorares/node-mysql2) 并[核验服务身份](https://dev.mysql.com/doc/refman/8.4/en/using-encrypted-connections.html)，用专用账户执行固定的 `SELECT 1`。禁止选择业务库、文件传输与多语句。详细指标仍可通过 Prometheus 读取[导出器](https://github.com/prometheus/mysqld_exporter)。

- 使用 [node-redis](https://github.com/redis/node-redis)，限定具名 [ACL 用户](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/)，仅发 [PING](https://redis.io/docs/latest/commands/ping/)。两类驱动均要求 TLS 1.2 以上、证书可信并匹配 DNS 名称。设置整次检查期限，关闭连接并禁止自动重连。

- [Elasticsearch](https://www.elastic.co/docs/api/doc/elasticsearch/operation/operation-cluster-health) 或 [OpenSearch](https://docs.opensearch.org/latest/api-reference/cluster-api/cluster-health/) 仅访问 `GET /_cluster/health`。支持 Bearer 或 ApiKey，默认要求绿色，单节点可明确允许黄色。无需访问索引内容。

- 用固定的 TraceQL 故障条件搜索 [Tempo](https://grafana.com/docs/tempo/latest/api_docs/)，使用秒级时间边界，取数上限为阈值加一。多租户选填单一 `X-Scope-OrgID`。按链路去重，超限仅展示下界。链路只覆盖已采集的请求，发布时应另配独立业务检查。

## 交互与验证

在基础设施分类增加四张可搜索的接入卡片。沿用现有网格、中性描边和焦点环。弹窗先填资源身份和归属，再填域名、端口、账户或服务地址和阈值。端口默认 3306 和 6379。显示 TLS、权限及线下凭据提示，不设密码输入。就地提示校验结果并保留失败草稿。资源筛选增加对应类型，沿用加载、空态、重试和只读状态。原型先验证键盘、主题和 320 像素窄屏，打包前验证隔离的 TLS 服务和受限的 HTTP 测试服务。

## Elasticsearch 原生接口演练

使用未经修改的 Elasticsearch 独立发行包扩展隔离演练。监听随机回环端口，通过私有配置建立临时初始化账户，签发只允许集群监控的短时 API 密钥。验证缺少授权时返回未知，授权后能观测绿色和黄色，以及调整副本后的恢复。所有请求都不使用客户地址。厂商发行包与测试凭据均不打入交接包。
