# 预览与导出脱敏诊断

[English](diagnostics.md) · [交互原型](diagnostics.html) · [可信插件](apps.zh-CN.md) · [项目汇总](insights.zh-CN.md)

## 迁移范围

[旧版桌面设置](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/src/features/settings/SettingsCenter.tsx#L846) 可以刷新并复制诊断报告。[旧内核](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs#L2768) 同时返回进程号、私有目录和最近 50 个事件的原始内容。新版通过可选插件恢复人工复核流程。参考 [OWASP 对日志排除项的建议](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)，仅从当前项目逐项构造白名单。计数仍可能透露业务规模，交给他人前请核对。

## 权限与生命周期

运营方审核同源代码后，按需将 `examples/chat-plugins/diagnostics` 加入插件目录，标识为 `dev.vibeone.diagnostics`。SDK 权限限制宿主提供的服务，无法隔离同源 JavaScript。插件独立打包，仅声明 `insights.read`。在「项目插件」选择「信任并启用 导出脱敏诊断」，再点「预览脱敏诊断」。启用时仅注册命令和面板。主动执行命令后，才由现有 [App SDK](../../../packages/plugin-sdk/src/app.ts) 调用一次 `insights.current`。Host 校验当前项目的正式成员身份。汇总不可用或格式异常时给出重试提示，隐藏底层错误及上次结果。关闭弹窗会取消请求。再次执行命令即可刷新。

传入临时面板前逐项构建报告。插件不会后台刷新、连接其他接口、调用模型、读取本机文件或日志、探测系统、访问剪贴板、持久化报告或对外发送。退出预览释放报告。「停用 导出脱敏诊断」移除命令，迟到的响应和原有按钮失效。已经下载的文件仍由用户保管。

## JSON v1

| 字段                                              | 含义                                                                                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `formatVersion`、`appApiVersion`、`schemaVersion` | 固定报告版本 `1`、App SDK 合约 `"0.1"`、当前 Host 数据库结构版本 `1`。不推测 Host 和模型版本。                                  |
| `agents`、`sessions`、`archived`                  | 项目 Agent 数、含归档的对话总数、其中已归档的数量。                                                                             |
| `node.online`、`node.engines`                     | 布尔值及按固定顺序列出的在线引擎 `codex` 和 `claude`。没有在线引擎时标为离线。                                                  |
| `total`                                           | 保留轮次中的 `turns`、`queued`、`running`、`cancelling`、`failed`、`interrupted`、`contextErrors`。错误计数可能和其他状态重叠。 |

数量必须是非负安全整数。子集超界、版本错误、引擎名未知或重复、节点状态矛盾、数字非法时拒绝生成。忽略其余字段，包括成员数量、模型用量、每日趋势、地址、日期、标识符、会话明细、标题与错误信息。仅序列化上述结构，使用两空格缩进及末尾一个换行，预览和下载的 UTF-8 字节完全一致。

## 复核与验收

展示只读 JSON、关键计数、「选中全部」和「下载诊断 JSON」。由用户自行复制选中文本。本人操作下载按钮时才生成本地 `application/json` Blob，文件名为 `vibeone-diagnostics.json`，随后[释放临时 URL](https://developer.mozilla.org/en-US/docs/Web/API/URL/revokeObjectURL_static)。[浏览器下载属性](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAnchorElement/download) 无法保证保存成功，不显示虚假的成功提示。保留[桌面端的下载限制](../../../clients/desktop/policy.mjs)，受限时可手动选中复制。

交互原型使用合成数据，验证 320、360、760、1100 像素下的明暗主题、键盘选中、下载字节、失败重试、节点离线和窄屏换行。插件接入后分别在两种 Host 验证额外字段、异常输入、取消、停用和无自动下载。
