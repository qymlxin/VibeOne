# 导入一份已核对的聊天摘录

[English](intake-bridge.md) · [Host 边界](../../adr/0004-chat-hosts.zh-CN.md) · [交付系统收件](../../../delivery/docs/design/delivery/cluster-integrations.zh-CN.md)

用户通过可选 App 导出自己选择的文本，下载一份 [CloudEvents](https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md) JSON 文件。跨系统传输前阅读原文并移除敏感信息。文件没有签名或身份证明，内容按不可信输入处理。浏览器和聊天 Host 均无需交付系统凭据。移除 App 或命令行工具后，两个系统仍能独立运行。

独立命令 `chat-intake` 只接收一个普通文件。要求 `specversion` 为 `1.0`，类型为 `io.vibeone.chat.excerpt.v1`，`id` 为 UUID，来源为 `urn:vibeone:chat:<来源项目>`，`datacontenttype` 为 `application/json`，`data` 只包含非空白的 `text`。分别校验来源项目和目标项目。目标项目沿用交付系统格式 `[A-Z][A-Z0-9_]{0,31}`。沿用收件上限 24,000 个 UTF-16 代码单元。拒绝过大文件、额外字段、重复键及非法 JSON。

在受信任环境的 `tools/chat-intake` 目录中运行。将 `CHAT_INTAKE_ORIGIN` 配置为已核准的交付系统 HTTPS 来源地址。HTTP 仅供本机测试。分别核对文件和目的地。首次执行仅在本地检查，输出元数据和确认摘要，不显示正文或凭据。

```sh
go run . -source Studio -target VO ./excerpt.json
```

确认后通过密钥管理器提供目标项目专用收件密钥 `CHAT_INTAKE_KEY`，将预览返回的 `confirmation` 值填入以下命令。确认摘要绑定文件字节、两个项目及目标地址，任何变化均需重新核对。

```sh
go run . -source Studio -target VO -confirm '<confirmation>' ./excerpt.json
```

命令保留来源和事件 ID，以固定来源标签作为作者，转换为一条 `io.vibeone.intake.requested` 事件。仅向 `/api/hooks/VO/intake` 提交一次，拒绝重定向，校验回执后显示收件 ID 和重复标记。超时可能无法判断提交结果。使用同一个已核对的文件和目标重试，服务端按目标项目、来源和事件 ID 去重。保留原 ID 改写已提交的文件无法覆盖草稿。使用新 ID 的导出视为独立事件。

此可选连接器仅用 Go 标准库，单独构建。桌面版、本地 Host 和 Go 聊天服务均不依赖该工具。目标系统负责收件、去重与后续操作。测试使用回环替身核对回执、权限、重放及非法输入。[可选交付服务](../../../delivery/services/delivery/)包含实际接收端与数据库集成测试。[需求空间](../../guides/requirements.zh-CN.md)也能生成该格式，重复导出未修改的同一修订会保留事件编号。
