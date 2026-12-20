# 固定会话的执行目录

[English](session-roots.md) · [执行节点](execution-node.zh-CN.md) · [桌面本机工具](tools.zh-CN.md) · [Host 契约](host-v1.zh-CN.md)

## 运维配置

一个节点仍然只连接一个 Host 和项目。`CHAT_WORKSPACE` 继续作为必填的默认工作目录。如果某些会话需要独立代码目录，将 `CHAT_SESSION_ROOTS` 设为私有 UTF-8 JSON 文件的绝对路径。每项依次填写会话 UUID 和工作目录绝对路径。成对列出可以在建立查询表前发现重复分配。

```json
[
  ["b310b94f-92a5-4541-b005-34704acda2c0", "/srv/projects/docs"],
  ["8b70bf67-747a-4113-a128-6dfc1bbabadb", "/srv/projects/api"]
]
```

- 在 Unix 使用专用账号。配置文件应位于所有代码目录和 `CHAT_STATE` 之外，归节点账号所有，只有该账号可读，建议权限 0600。拒绝链接、存在多份硬链接的文件、超过 64 KiB 的文件、无效配置、重复会话标识和超过 32 项的分配。
- 使用独立且经过审核的目录。拒绝路径别名、重复或嵌套目录、与私有状态目录重叠、敏感路径及不安全的文件。现有 `CHAT_EDIT` 策略适用于全部目录，默认为只读。映射文件不能授权工具、凭据、额外目录访问或模型提供方。
- 首次执行前配置新会话。停止节点，更新文件，运行 `node --experimental-strip-types apps/runner/chat/main.ts --check` 后重启。检查不会调用模型。桌面目录选择、消息与 App 都不能指定 SDK 的目录。切换桌面目录只影响本机工具。

## 稳定执行

节点按会话 UUID 查询目录，只有未指定目录的会话才可使用默认目录。启动时校验配置文件，执行前检查文件是否被替换或修改。每轮重新检查选中的代码目录。[Codex 的 workingDirectory 和 resumeThread](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) 及 [Claude 的 cwd 和 resume](https://code.claude.com/docs/en/agent-sdk/sessions) 均绑定该目录。进程仍需操作系统级隔离。文件系统检查无法隔离恶意程序或阻止所有并发修改。

在 `CHAT_STATE` 内按 Host、项目、节点和会话保存规范路径、设备号与 inode 的私有指纹。同一会话内所有成员共用这份绑定，重置上下文后也保持不变。继续分别校验成员、引擎、编辑策略和 SDK 上下文。旧上下文必须先通过已有私有索引的验证，再记录首次目录绑定。私有状态需要和原代码目录一起备份。更换代码目录或重新检出到新目录时，请创建新会话。

启动时拒绝无效配置。运行中配置丢失、文件变动或代码目录不安全时停止执行。绑定冲突或无法续接时返回 `context_error`。绝不自动改用其他目录或另起 SDK 会话。Host、UI、插件及 SDK 契约均保持不变。只将选中的目录传给 SDK。映射和私有记录不会进入提供方进程环境或 Host 诊断。

使用临时目录和注入的 SDK 测试替身离线验证。覆盖默认路由、Codex 和 Claude 独立目录、同会话成员、重启、新成员、重置、配置变动、删除映射、目录替换与拒绝续接。
