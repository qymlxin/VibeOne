# 离线创建和检查聊天 App

[English](portable-author.md) · [聊天 App](apps.zh-CN.md) · [签名发布](portable-apps.zh-CN.md) · [旧版作者工具](https://github.com/qymlxin/VibeOne/blob/2820a8a/scripts/plugin.ts) · [旧版校验器](https://github.com/qymlxin/VibeOne/blob/2820a8a/scripts/validate-plugin.ts)

恢复独立浏览器 App 的本地创建和预检。旧版工作流会构建 Node worker 和 TypeScript 入口。新版由可选的 Rust 终端客户端生成源文件，受信打包沿用 [stage.mjs](../../../apps/web/chat/stage.mjs)。两种 Host 均无需引入解析器、Node worker 或包管理器。

## 本地操作

```sh
vibeone-chat plugins create "$NEW_DIRECTORY" org.example.plan
vibeone-chat plugins check "$NEW_DIRECTORY"
```

在 Linux 或 macOS 中选用受信已有目录下的绝对路径，目标目录必须尚未创建。使用符合[网页清单规范](../../../apps/web/chat/catalog.ts)的小写点分标识。创建成功后，私有目录内只有三个文件。

- `plugin.json` 声明一个草稿命令、一个说明面板及唯一权限 `composer.write`。发布前核对并替换本地示例的作者信息。
- `app.mjs` 是独立 ES 模块源码，默认导出 App 0.1 对象。命令只插入可编辑的计划模板，不能通过该权限提交消息。
- `app-types.d.ts` 通过 [JSDoc 类型引用](https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html)为当前示例提供有限的编辑器提示，运行时不会导入。修改源码时同步维护声明。实际行为以 [SDK](../../../packages/plugin-sdk/src/app.ts)和 Host 授权为准。

通过已打开的父目录句柄，在新建的同级 0700 目录内以 0600 权限生成全部文件，再[原子改名且禁止覆盖](https://docs.rs/rustix/latest/rustix/fs/fn.renameat_with.html)。拒绝已有文件、目录或链接，绝不删除原有目标。不会把清单中的路径用于读写操作。

## 检查范围

沿用[离线核验的目录及链接检查](portable-apps.zh-CN.md)，只从固定的 `plugin.json` 和 `app.mjs` 读取内容。拒绝组内或公开可写、非常规文件、多重链接、无效 UTF-8、过大或空白的源码。与打包规则一致，清单最多 16 KiB，模块最多 256 KiB。使用与发布工具一致的元数据、贡献项编号和单项权限校验。默认检查常见的 App 0.1 入口标志，输出 `syntaxChecked: false`、源码字节数和两个独立文件摘要。注释或字符串也可能包含入口标志，不能据此证明 JavaScript 语法、实际行为、安全性或权限隔离。

需要源码级检查时，在作者工作站显式编译可选功能。

```sh
cargo build --locked --features app-syntax --manifest-path crates/chat-cli/Cargo.toml
crates/chat-cli/target/debug/vibeone-chat plugins check "$NEW_DIRECTORY" --syntax
```

没有编译该功能时，显式开关必须失败。启用时使用 [Tree-sitter 解析器](https://docs.rs/tree-sitter/latest/tree_sitter/struct.Parser.html)和 [JavaScript 语法](https://docs.rs/tree-sitter-javascript/latest/tree_sitter_javascript/)，限制输入、耗时和语法树规模。拒绝语法错误、模块导入、额外导出和不规范入口。默认导出对象需要字面量 `apiVersion` 为 `0.1` 和 `activate` 方法。核对 `commands.register` 和 `panels.register` 使用的字面编号与清单一致。参考[仓库示例](../../../examples/chat-plugins)中的直接注册方式。动态编号和别名可能被拒绝。检查过程不会执行代码、解析依赖或证明控制流。

两个命令都不会拉起其他进程、打开凭证、连接 Host 或模型、执行 JavaScript 或发布资源。请把全部源码视作未受信内容。人工核对后才能交给受信环境中的既有打包工具，检查构建结果并完成[签名发布和客户端授权](portable-apps.zh-CN.md)。源码指纹不能替代签名包摘要。

## 原型及验证

合成草稿模板通过 TypeScript 严格 JavaScript 检查，并在独立目录使用已有打包工具成功生成目录。解析器能读取仓库四个示例模块。在 macOS 开发机上仅加入解析器的体积实验中，优化构建从 5,405,328 增至 5,935,488 字节。八项附加依赖及 C 语法编译不进入默认构建。使用全新临时目录测试普通和可选构建、非法清单、畸形源码、链接、发布失败、并发创建、控制字符和一旦执行就会产生副作用的代码。禁止为检查第三方脚本而加载执行它。

可选检查器限制遍历深度为 128、语法节点为 100,000 个，解析和遍历总预算为两秒。联测覆盖仓库六个 App 及生成的示例。含 100,000 层嵌套圆括号、200,000 个未匹配花括号、120,000 条语句或空字符的输入均被拒绝，不会产生报告。可用以下命令复测两种构建。

```sh
cargo test --locked --manifest-path crates/chat-cli/Cargo.toml
cargo test --locked --features app-syntax --manifest-path crates/chat-cli/Cargo.toml
```
