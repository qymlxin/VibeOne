# 在终端核对单次请求

[English](portable-decisions.md) · [Host 单次确认](decisions.zh-CN.md) · [终端访问](portable-cli.zh-CN.md)

运维人员须先启用现有的[官方 Claude SDK 单次确认流程](decisions.zh-CN.md)。主客户端的 VibeOne 用户只查看自己发起轮次的请求。终端不会接入 Claude、读取供应商登录资料或改变供应商策略。网页或终端的决定仅对当前有效租约下的一次待处理请求生效。最终由 Host 判断身份和请求归属。设备、App、只读成员及执行节点不能审批，不支持批量同意、长期规则或模拟 Codex 交互。

## 操作

使用 `vibeone-chat inbox PROJECT` 查看待办编号和近期状态。查看和关闭不会处理请求。使用本机前台终端运行 `vibeone-chat review PROJECT REQUEST_UUID`。核对当前来源、账号、项目、会话编号、轮次编号、工具、范围和剩余时限。摘要和提问内容均不可信。**界面无法展示文件差异和写入正文。** 写入可能覆盖文件，编辑可能替换全部匹配项。影响不明时请拒绝或暂不处理。

```text
Project VO   Session SESSION   Turn TURN
Write src/example.rs   250 bytes
Scope only. File contents are unavailable.
Choose allow, deny or Enter to leave pending >
Confirm this single decision with the exact phrase shown >
```

提问时选择 `answer` 或 `deny`。每个问题均需一项回答。可输入显示的从 1 开始的编号，多选用逗号分隔，或输入 `text 手写答案`。请勿输入凭证。仅提交给 Host 时将编号转为从 0 开始的下标。核对选择后，准确输入界面显示的动作和新生成的随机确认码。拒绝同样需要确认。空输入、选项无效、确认不一致、超时或退出均不会发送决定。提交前重新读取待办，内容改变、过期或消失时停止。回执仅表示决定已记录，不代表工具执行成功。

## 边界与验证

- 核对[终端属性](https://doc.rust-lang.org/std/io/trait.IsTerminal.html)、[前台进程组](https://docs.rs/rustix/latest/rustix/termios/fn.tcgetpgrp.html)和控制终端。三个标准流须指向同一 TTY，拒绝带有 SSH 或 Mosh 连接标记的会话。重定向、管道、接口传入的答案和命令参数不能用于授权。随机确认码仅在本次操作生成，直接从控制终端[限时读取](https://docs.rs/rustix/latest/rustix/event/fn.poll.html)。本机终端安全仍依赖操作系统和操作者。
- 展示前核验 [Host 的请求边界](decisions.zh-CN.md)及终端文本限制。绝不打开预览中的路径。拒绝未知工具、重复编号、隐藏控制符或错误问题格式。不持久化答案。只有传输结果不明时，才可在同一次交互内再次人工确认，以相同请求 UUID 和完全相同的正文重试一次。禁止自动重发，离开后查看待办状态。
- 实现前使用合成的前台终端验证，只有完整匹配两步确认才通过。使用临时 Host 夹具验证同意、拒绝、问题答案、过期、待办变化、控制符、角色限制、重定向和手动重试。运行 `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`。
