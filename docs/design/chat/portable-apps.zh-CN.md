# 离线发布已签核的聊天 App

[English](portable-apps.md) · [App 源码检查](portable-author.zh-CN.md) · [Web App 边界](apps.zh-CN.md) · [终端客户端](portable-cli.zh-CN.md) · [现有分发做法](https://github.com/qymlxin/VibeOne/blob/v0.4.0/docs/design/delivery/distribution.zh-CN.md)

## 边界

将[旧版本地目录流程](https://github.com/qymlxin/VibeOne/blob/2820a8a/crates/core/src/kernel.rs)与插件加载、启用分开。可信构建方使用现有[打包流程](../../../apps/web/chat/stage.mjs)处理审核过的本地 App 0.1 源码。将生成的 `catalog.json` 及其中引用的 `<digest>.mjs` 置于独立目录分发。部署方可在 macOS 或 Linux 使用 `vibeone-chat` 验证并发布。工具不会拉取仓库、安装依赖、执行构建或插件、连接模型或 Host。跳过 VibeOne 凭据加载，不访问 SSH 用户目录、代理套接字或签名私钥。

发布方核对已构建的 JavaScript、申请权限、项目可见范围和清单。使用 [OpenSSH 分离式签名](https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig)对目录清单原始字节签名，保留末尾换行，命名空间为 `vibeone-chat-apps`。通过另一条可信渠道提供本次目录清单的预期 SHA-256。旧的有效签名无法单独证明时效。部署方将 `.sig` 分离式签名、独立的[允许签核人策略](https://man.openbsd.org/ssh-keygen#ALLOWED_SIGNERS)及可选的公开撤销列表（`.pub` 或 `.krl`）放在包和站点目录以外。用专用 `allowed_signers` 或 `.signers` 文件精确限制签核人和命名空间。下例占位符需替换为独立配置的公钥。

```text
reviewer@example.org namespaces="vibeone-chat-apps" ssh-ed25519 PUBLIC_KEY_BASE64
```

## 核对与发布

使用普通文件及目录的绝对路径。拒绝链接、允许组或其他用户写入的路径、SSH 配置路径及包内自带信任策略。目标站点须已从可信前端构建生成 `assets/apps/catalog.json`。仅允许获授权的部署人员写入站点，变更前保留可恢复副本。停止其他部署工具，多个副本须协调使用同一份签核目录。

```sh
set -- --source "$REVIEWED_APPS" --signature "$RELEASE_SIG" \
  --signers "$APP_SIGNERS" --principal reviewer@example.org \
  --sha256 "$EXPECTED_SHA256" --revocations "$REVOCATIONS"
vibeone-chat plugins verify "$@"
vibeone-chat plugins publish "$@" --web "$WEB_ROOT"
vibeone-chat plugins publish "$@" --web "$WEB_ROOT" --apply --confirm "$REVIEWED_PLAN"
```

策略提供撤销列表时始终传入 `--revocations`。第一条命令验证包，第二条预览变更。核对签核人、目录摘要、项目范围、App 编号、版本、申请权限、内容摘要，以及新增、替换和移除列表。第三条命令只使用刚核对过的确认摘要。确认绑定现有目录、签核包、签名、信任策略、签核人和目标。计划变化须重新预览。显式签署的空目录可撤回所有 App 的发现入口。回滚时重新核对独立批准的历史版本并走同一流程。

## 保护与验证

- 仅运行 `/usr/bin/ssh-keygen -Y verify`，工作目录为独立临时目录，清空继承环境，使用固定命名空间、显式公开文件和目录原始字节。工具缺失、签名错误、密钥撤销、摘要不符或 App 契约无效时拒绝。目录清单、单个插件包和单个公开策略文件分别不超过 1 MiB，最多 32 个 App。仅按清单读取有摘要的文件。
- 校验当前及待发布目录中的全部包摘要。应用时持有独占目录锁，先发布完整的不可变文件，再在相同文件系统[原子替换目录清单](https://docs.rs/rustix/latest/rustix/fs/fn.renameat.html)。预检失败仍使用旧目录。切换前写入中断可能留下未引用的不可变文件。旧标签页退出前保留旧包。切换后若目录同步失败，须由部署人员核对当前清单与存储状态。
- `plugins list` 展示公开元数据。Web 用户仍须核对每个版本并手动启用。[浏览器完整性检查](https://developer.mozilla.org/en-US/docs/Web/Security/Subresource_Integrity)核实收到的脚本字节。权限声明描述 App SDK 能力，同源 JavaScript 仍可接触页面，须持续做好代码审核和站点写权限控制。离线签名覆盖此发布路径，不能阻止其他有写权限的操作者另行替换站点文件。
- 实现前，四个本地示例及临时合成签名夹具验证签名接受、内容篡改、签核人错误、命名空间不符及密钥撤销。另在临时目录验证锁、不可变文件发布和原子切换。运行 `cargo test --locked --manifest-path crates/chat-cli/Cargo.toml`，无需既有身份、密钥或外部网络服务。

## 单项权限

每个包只允许声明一项权限。原有选项为 `selection.read`、`composer.write` 和 `activity.read`。[个人工具](personal-apps.zh-CN.md)也可以选择 `storage.local` 在浏览器本地按项目、用户及 App 保存记录，或选择 `insights.read` 供用户主动查看匿名项目汇总。脚本摘要不变时，权限变更也须重新核对。同时声明多项权限，包括组合这两种新权限，都会在检查及发布时被拒绝。终端不会为这些 App 读取浏览器记录或请求项目汇总。
