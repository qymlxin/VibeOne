# macOS 手动启动器

[English](personal-launch.md) · [原版启动](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts#L124-L204) · [Rust Host](local-host.zh-CN.md) · [桌面端](../../../clients/desktop/README.zh-CN.md)

## 当前源码

在 [VibeOne](one-desktop.zh-CN.md) 中选择「本机运行 → 使用本机网页模式」。选择后由 Electron 启动 Rust，切换或退出时停止本次子进程。通过「连接」菜单打开浏览器，桌面窗口与浏览器均需单独登录。保留桌面数据需另行确认 `KEEP`。下述独立启动器仍用于兼容验证。

## 已发布的 0.5.1 与手动 ZIP

需要浏览器接入或独立管理执行节点时，从 DMG 完整复制 **VibeOne Connect** 文件夹。自带执行进程的应用见[个人桌面版](../../guides/personal-desktop.zh-CN.md)。内含应用使用临时签名，未经 Apple 公证。访达双击 **Start Local Web.command**，先启动随包的 Rust Host，再打开独立桌面客户端。浏览器可接入同一台 Host。启动脚本管理子进程，Electron、Host 和离线工具的职责各自独立。保持聊天页面、渲染层权限和 SDK 进程边界。连接工具中不含执行节点和模型登录态。

复用已有登录页及明暗主题、键盘交互。终端保持打开，显示地址、个人访问密钥路径和停止方法。用户手工输入个人密钥。关闭桌面后，Host 继续运行，直至在启动终端按 Ctrl+C。停止后重新双击即可再次进入。停止前先保存草稿、结束执行。终端不输出密钥。

## 验证

用独立用户目录、含空格的路径和空闲回环端口验证。在 ~/VibeOne-personal-v1 只初始化一次私有目录。已有目录不合法、链接或端口占用时停止，避免误连其他 Host。仅传入允许的环境值。Electron 使用单独的用户目录，默认固定回环端口 4331。必须同时核对随包 Host 自身报告的启动状态和健康检查，才能启动桌面。退出只回收本次子进程。二次启动不能停止已有 Host。用窗口替身验证重启、状态保留、失败、关窗和清理，另行验证打包后的真实客户端。核对压缩包及校验和。

## 可选本机数据

上文介绍默认启动方式。[保留模式](personal-retain.zh-CN.md)使用 `Start Local Web and Keep Data.command`，要求固定端口并逐次确认。正常退出会保存限定的本机记录并停止托管的 Host。两种方式使用同一份个人项目持久历史。连接工具内含[八个插件的目录](catalog-kit.zh-CN.md)，不预先授权。实际执行前请先核对[节点接入说明](node-setup.zh-CN.md)。
