# 在本机体验需求交付工作台

[English](cluster-demo.md) · [双副本部署](cluster-deploy.zh-CN.md)

## 启动隔离环境

在 macOS 或 Linux 上使用普通用户，准备 Node.js 22.18 及以上、npm、支持 1.26.12 工具链的 Go、Rust 和 Cargo，以及本地 PostgreSQL 工具。演示已用 PostgreSQL 16 验证。启动器会在 `PATH` 和 Homebrew、Debian 常用的 PostgreSQL 16 目录中查找 `initdb` 和 `pg_ctl`。也可将 `PG_BIN` 设为这两个程序所在目录的绝对路径。在交付模块根目录（`delivery/`）运行以下命令。

```sh
npm ci --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run demo:cluster
```

命令先构建 React 客户端和 Rust WebAssembly 模块。本地启动器用随机回环端口运行一个 Go API，用私有 Unix 套接字运行临时 PostgreSQL，并预载两个示例 App。示例数据通过与网页相同的鉴权命令生成。演示沿用现有界面，不启动 SDK 执行器，不发送通知，也不执行部署。

手动打开终端给出的本地网址，再用本机编辑器打开提示的 `access-keys.txt`，将某行的密钥值复制到登录框。每次启动都会生成新密钥，保存在权限为 `0600` 的私有文件中。请勿转发文件或密钥。启动器不会打印密钥或自动打开浏览器。

## 体验不同角色

| 密钥标签          | 角色   | 建议操作                                                          |
| ----------------- | ------ | ----------------------------------------------------------------- |
| VO_PM             | 产品   | 分拣收件箱中待处理的消息，在 VO-1 查看已关联的原始诉求。          |
| VO_DEV            | 开发   | 在 VO-1 继续完善导出方案，或推进 VO-3 正在开发的任务。            |
| VO_QA             | 评审   | 核对 VO-2 的方案和任务，批准或退回设计。                          |
| VO_OPS            | 运维   | 查看 VO-3 的运维任务及其依赖的前置工作。                          |
| VO_READ           | 只读   | 浏览相同的数据，确认只读成员可见范围。                            |
| VO_ADM / VO_ADMIN | 管理员 | 打开插件中心，按需安装任务依赖分析。VO_ADM 还能切换到第二个项目。 |

VO 项目已启用交付核对插件，在需求概览中可见只读面板。两个示例插件都只申请 `workspace.read` 权限，任务依赖分析默认未安装。在同一浏览器配置中切换角色前请先退出登录，也可用多个独立浏览器配置同时体验不同角色。

## 停止与重置

在启动终端按 Ctrl+C，或向 Node 启动器发送 SIGTERM。正常关闭会停止 Go API 和 PostgreSQL，同时清理临时目录、密钥与所有演示修改。再次启动时会生成新数据和密钥。强制结束进程可能留下临时文件和进程。请仅使用模拟数据。如需持久化的多副本体验，请参考[部署指南](cluster-deploy.zh-CN.md)。
