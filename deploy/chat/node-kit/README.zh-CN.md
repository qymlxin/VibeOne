# VibeOne · 可选聊天执行节点

[English](README.md)

此包包含原有 TypeScript 聊天执行进程的源码和独立 npm 锁文件。个人 Rust Host 或服务端 Go Host 负责排队与授权。没有执行节点时，新轮次保持排队。安装过程不会启动节点。此包不含供应商运行时、第三方二进制、凭证或会话数据。

## 隔离安装

1. 解压前，使用可信发布渠道提供的 SHA-256 核对归档。使用新的空目录，与工作区、npm 工作区和私有状态分开。每个项目使用独立非特权账号或容器，隔离无关凭证、系统套接字和数据库。
2. 在两个软件包均支持的平台上准备 [Node.js 22.18 或更新版本](https://nodejs.org/docs/latest-v22.x/api/typescript.html)及 npm。安装环境中不要注入运行时凭证。在解压目录内执行下列命令。

```sh
npm ci --no-audit --no-fund
```

冷缓存时，[npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/) 需要访问包仓库。保留可选平台包，安装锁定的 [Codex SDK](https://developers.openai.com/codex/sdk/)、[Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart)、Zod 和相关依赖。锁文件不匹配、平台不支持或校验失败时停止操作。禁止替换运行时、改锁文件、提取已登录用户的凭证或换用其他调用渠道。

## 配置单个项目

仅在运行时通过服务管理器注入以下环境变量。请勿把密钥放入命令参数、日志、聊天消息或工作区文件。使用独立且已获授权的 API 密钥。禁止使用浏览器 Cookie、订阅令牌、OAuth 缓存或共享登录账号。

| 变量                                  | 取值                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| `CHAT_ORIGIN`、`CHAT_PROJECT`         | Host 的精确源地址和项目 ID。使用 HTTPS 或回环 HTTP，源地址末尾不带斜杠。        |
| `CHAT_INSTANCE`、`CHAT_NODE`          | 固定节点名和项目专用节点凭证。禁止使用用户访问密钥。                            |
| `CHAT_WORKSPACE`                      | 已审查的绝对工作目录，排除密钥、链接和本地供应商配置。Codex 使用 Git 工作副本。 |
| `CHAT_STATE`                          | 工作目录和安装目录之外的私有绝对路径。仅允许节点账号访问，Unix 权限为 0700。    |
| `OPENAI_API_KEY`、`ANTHROPIC_API_KEY` | 至少为一个引擎提供对应密钥。所有凭证必须互不相同。                              |

默认不设置 `CHAT_EDIT` 和 `CHAT_INTERACTIVE`，保持只读且不发起交互回调。`CHAT_EDIT=1` 允许该节点处理的项目轮次编辑文件。`CHAT_INTERACTIVE=1` 为原发起用户启用 Claude 支持的交互决策。文件审批仅描述操作范围和字节数。若必须先审阅补丁，请保持只读。

## 启动前检查

```sh
node --experimental-strip-types chat/main.ts --check
```

核对输出的项目、实例、引擎和编辑权限。检查可能创建私有状态目录，不会轮询 Host、启动模型或验证供应商访问权限。失败时检查路径、权限和配置，切勿打印密钥。

只有明确获准处理真实任务后，才通过服务管理器执行以下命令。真实轮次可能产生服务商费用。

```sh
node --experimental-strip-types chat/main.ts
```

更新安装前先停止进程。重启时保留原有节点身份、工作目录和受保护的状态。把新版安装到新目录并复查配置，保留旧版本以便回滚。禁止随归档发布私有状态。
