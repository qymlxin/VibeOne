# 可选的执行节点源码包

[English](node-kit.md) · [现有节点](execution-node.zh-CN.md) · [架构边界](../../adr/0004-chat-hosts.zh-CN.md) · [运维说明](../../../deploy/chat/node-kit/README.zh-CN.md)

## 部署边界

运维可以单独安装现有聊天执行节点，无需安装整仓依赖、浏览器构建工具、Electron 或交付服务。个人 Rust Host、Go 服务端 Host、各客户端和可选执行进程保持独立。本次仅调整构建期分发，不增加 Host 协议、App 权限、服务、模型供应商、接口或程序路径覆盖，不自动启动节点或修改运行时。

节点只调用 [Codex TypeScript SDK](https://developers.openai.com/codex/sdk/) 和 [Claude Agent SDK](https://platform.claude.com/docs/en/agent-sdk/quickstart)。与仓库一致，使用[支持直接运行 TypeScript 的 Node.js 22.18 或更新版本](https://nodejs.org/docs/latest-v22.x/api/typescript.html)。运维在独立账号的隔离目录中安装锁定版本、必需的对等依赖和适用的官方平台包。源码包不得携带第三方软件包、模型运行时、密钥、OAuth 数据、登录凭证、会话文件或机器配置。

## 离线构建

打包任务先按绝对路径在私有空间创建普通空目录。调用[构建器](../../../scripts/chat-node-kit.mjs)的 `await prepareNodeKit(dir)`，把返回的相对文件列表直接交给既有归档步骤。检查目标目录，限量读取无链接的普通输入文件，全部预检通过后采用独占创建方式写入。构建失败由调用方清理。禁止递归打包目录。构建期间不启动 npm、不执行复制的源码、不连接包仓库、不读取环境配置。

仅允许以下 14 个文件进入归档。

- `README.md` 和 `README.zh-CN.md` 提供双语运维说明。
- 私有 `package.json` 声明 ES 模块、Node 版本和与[执行器](../../../apps/runner/package.json)完全一致的三个固定版本直接依赖。无生命周期或启动脚本。
- 独立 [npm 第三版锁文件](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json/)保留[仓库锁文件](../../../package-lock.json)中可达的条目。从 `@openai/codex-sdk`、`@anthropic-ai/claude-agent-sdk` 和 `zod` 出发，先解析嵌套依赖，再解析提升到上层的依赖。包含必需的对等依赖、普通依赖及所有平台的可选包。仅被可选对等依赖引用的包不主动引入。保留原有下载地址和 SHA-512 完整性值。拒绝不一致、工作区链接、其他注册表、缺失依赖和不支持的锁文件结构。检查可选对等依赖的引用地址，拒绝指向包内 `bin/` 目录以外的命令入口。检查两个 SDK 是否均有 macOS 和 Linux 的 arm64、x64 平台锁项。更新依赖时复核源码和分发边界。
- 逐字节复制[原文件](../../../apps/runner/chat)到 `chat/` 下，文件名限定为 `claude.ts`、`codex.ts`、`decisions.ts`、`doctor.ts`、`host.ts`、`main.ts`、`node.ts`、`public.ts`、`session-roots.ts` 和 `settings.ts`。引入新模块时复核并测试此清单。禁止搜索用户、运行时或供应商目录。

## 验证

无需安装工作区依赖即可执行 `node --test scripts/chat-node-kit.test.mjs`，检查构建可复现、内容范围、源码一致、嵌套依赖、平台包、错误输入、链接、目标冲突和无关文件。同时在未安装依赖的一次性目录内运行打包后的 `--doctor`，要求报告两个 SDK 无法加载、源码包保持不变、不自动启动安装程序。发布人员应使用受信任的干净代码副本，并在安装前核对归档校验值。

单独执行 `CHAT_NODE_KIT_INSTALL=1 node --test scripts/chat-node-kit.test.mjs`，显式允许在一次性目录中运行 [npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/)。冷缓存需要访问 npm。使用隔离的用户目录和不可用的合成凭证，在受限文件权限下执行[离线诊断](node-doctor.zh-CN.md) `node --experimental-strip-types chat/main.ts --doctor`，再运行 `node --experimental-strip-types chat/main.ts --check`。检查缺失密钥、两个引擎单独及同时配置时的结果，确认不输出密钥、不轮询 Host、不产生会话文件。这些检查只验证配置，不能证明服务商访问权限、计费情况、其他平台兼容性或实际执行结果。

### 原型实测

实现前，在 macOS arm64 私有临时环境使用 Node 22.22.0 和 npm 10.9.4，从仓库 458 条非根锁项中选出 120 条。冷安装还原 108 个包，包括两个引擎对应的官方平台包。上述四组配置检查均通过，工作区和状态目录保持为空，回环监听器未收到任何连接。数量仅对应本次锁文件版本。此探针禁止调用真实模型。
