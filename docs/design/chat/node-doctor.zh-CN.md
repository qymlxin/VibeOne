# 执行节点离线诊断

[English](node-doctor.md) · [旧版环境检查](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/provider-probe.md) · [执行节点](execution-node.zh-CN.md) · [源码包](node-kit.zh-CN.md)

## 运维用法

在独立节点目录中运行 `node --experimental-strip-types chat/main.ts --doctor`。在仓库中改用 `apps/runner/chat/main.ts`。不接受其他参数。标准输出仅一行 JSON，静态检查全部通过时退出码为 0，有失败项时为 1。每次重试重新检查，结果不持久化。

```text
{"mode":"offline","ready":false,"checks":[{"id":"origin","ok":true},{"id":"project","ok":true},{"id":"instance","ok":true},{"id":"credentials","ok":false},{"id":"flags","ok":true},{"id":"paths","ok":true},{"id":"codexSdk","ok":true},{"id":"claudeSdk","ok":true}],"unchecked":["filesystem","host","login","models","quota"]}
```

`ready` 仅表示**离线检查通过**。根据失败项标识显示对应的本地提示。即使全部通过，也应保留未验证项目。

| 固定标识                | 失败时的检查建议                                                                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `origin`                | 使用精确的 HTTPS 或回环 HTTP 源地址，不带路径和尾部斜杠。                                                                                                    |
| `project`               | 使用 ASCII 字母开头，后面最多 47 个字母、数字、下划线或连字符。                                                                                              |
| `instance`              | 使用 1–64 个 ASCII 字母、数字、下划线或连字符。                                                                                                              |
| `credentials`           | 通过服务管理器设置项目节点密钥和至少一个独立供应商 API 密钥。所有凭证互不相同，每个由 32–4,096 个不含空格的可打印 ASCII 字符组成。禁止在求助消息中粘贴凭证。 |
| `flags`                 | `CHAT_EDIT` 和 `CHAT_INTERACTIVE` 保持未设置或使用 `0`、`1`。                                                                                                |
| `paths`                 | 工作目录和状态目录需为绝对路径。若提供会话映射，使用规范化的绝对文件路径。                                                                                   |
| `codexSdk`、`claudeSdk` | 根据可信锁文件核对官方包安装情况。即使只配置一个引擎，两个公开入口也都需要可加载。                                                                           |

## 契约和隐私

与现有 `settings` 共用纯输入校验规则。诊断仅读取本节点显式配置的变量，凭证校验合并为一项，只输出布尔检查结果。禁止输出配置值、已选引擎、路径、配置中的标识符、异常正文、SDK 消息或堆栈。禁止探测目录、读取会话映射、SDK 内部文件、操作系统凭证或其他应用。不创建状态、不搜索 PATH、不启动其他程序、不连接 Host、不请求模型、不检查 OAuth、不增加传输协议。不增加 Host 接口、App 权限或自动安装能力。

分别加载 [Codex](https://developers.openai.com/codex/sdk/) 和 [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart) 官方包公开入口，只检查 `Codex` 和 `query` 的导出类型是否为函数。禁止实例化、调用或修改。导入失败只影响对应检查项。两个现有适配器分别为此检查提供只读布尔值。所有 SDK 导入均保留在已批准的适配器内。仅在运维选择 `--check` 或实际运行时加载原执行模块，避免缺少依赖时无法诊断。

`--check` 仍检查运维配置的路径和映射，可能创建私有状态目录。只有显式启动实际运行模式才处理 Host 任务。两种诊断模式均不验证登录、账号权限、模型资格、额度或计费。

## 原型与验证

实现前使用合成数据验证了 8 个检查项的全部 256 种组合。每种结果均仅一行且少于 512 字节，不含输入值。Node 在仅读仓库、禁止写文件和启动子进程的权限下成功加载锁定的公开导出，临时用户目录保持为空。

使用合法和非法合成输入对照现有配置校验。限制命令行只能读取仓库代码和软件包。检查顺序固定、同时报告全部失败项、SDK 缺失、参数错误、输出脱敏、无工作区与会话读写、原 `--check` 行为不变，以及独立安装包可运行。禁止使用真实账号测试。
