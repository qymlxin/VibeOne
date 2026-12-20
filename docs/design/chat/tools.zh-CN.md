# 桌面本机工具

[English](tools.md) · [交互原型](tools.html) · [原工作台](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/workspace-tool-extensions.md)

聊天 Host 保持轻量，不提供 Shell、Git 和文件系统接口。可选桌面发行包使用两个隔离的沙箱视图。聊天页只可通知项目、用户、会话、外观和活动变化，或请求切换面板。这些信息仅供定位，不能授权访问。本地数据和工具 IPC 不回传给聊天页。独立的本地 React 页面承载工具。桌面端校验请求来自哪个主框架，使用系统目录选择器授权，把不透明目录 ID 绑定到规范路径、设备和 inode。按 Host 来源、用户和项目保存本机偏好。每个会话记住一个本机工作目录，切换目录只改变桌面上下文。官方 SDK 节点的执行目录继续独立授权。

## 交互和信任边界

- 保留四横杠与原有中性配色。页头或 Cmd/Ctrl J 切换右面板。分隔条可拖动、方向键调整或折叠。窄屏下工具占满窗口。收起时保留标签和 PTY。关闭标签、停用、切换目录或会话、退出时释放对应资源。
- 首行选择最多 32 个互不重叠的根目录，支持批量添加。移除只解除关联，保留原文件。下方开关工具标签。区分空白、选中、加载和可重试的错误状态，键盘焦点用钴蓝描边。本机插件管理列出权限，按项目启停，支持双主题和键盘导航。未带本机插件时，基础桌面与 Web 继续工作。
- 使用原有 App SDK、固定版本和作用域清理复用[四个 App 的源代码](https://github.com/qymlxin/VibeOnePlugin/tree/ab413c5db3da6fc32f1cc04fd38821c76a94c413)。不打包任何 Agent 适配器。文件插件授权目录树、UTF-8 预览、检索及手动保存本机文本产物。变更插件只读 Git 状态、暂存或工作树补丁及近期提交。展示实际增删、二进制和截断信息。终端授权交互式本机用户 Shell，支持真实 PTY 字节与尺寸调整。Shell 可离开工作目录，须主动启用并打开可见标签。网页插件使用独立 HTTP(S) 预览，不共享聊天 Cookie、预加载脚本、本地文件或弹窗。
- Rust 本机工具经子进程管道传递有界 JSON，无网络监听。Electron 负责系统视图、选择器与生命周期。限制并发读取和终端数量。分别校验 Git 命令和路径穿越。仅选择受信的本机仓库。用户负责终端命令，工具不会自动提交内容给模型。
- 使用包含多目录、空格、符号链接、暂存及未暂存文件的演练仓库。验证真实 PTY 输入、调整尺寸、清理、插件停用和拒绝越权请求。检查实际界面双主题及未安装扩展时的独立客户端。

参考 [Orca](https://github.com/stablyai/orca)、[VS Code 多根工作区](https://code.visualstudio.com/docs/editing/workspaces/multi-root-workspaces)、[Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security) 和 [xterm.js 安全说明](https://xtermjs.org/docs/guides/security/)。已检查 1180 和 360 CSS 像素原型，切换标签与深色外观时页面无横向溢出。
