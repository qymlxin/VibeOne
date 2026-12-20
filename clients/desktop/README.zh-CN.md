# VibeOne 桌面接入端

[English](README.md) · [Host 决策](../../docs/adr/0004-chat-hosts.zh-CN.md) · [工作台与原型](../../docs/design/chat/workbench.zh-CN.md)

## 窗口与信任边界

窗口行为参考[原桌面主进程](https://github.com/qymlxin/VibeOne/blob/2820a8a/apps/desktop/electron/main.ts)。桌面端与浏览器使用同一套 React 工作台，页面由独立运行的 Rust 或 Go 聊天 Host 提供。保留原生标题栏，窗口初始尺寸为 1280 × 840。窄屏沿用工作台的紧凑侧栏、键盘编辑、主题与无障碍设计。登录凭据只留在内存。使用已确认的[四条形图标](../../assets/brand/README.zh-CN.md)。首次连接失败时可在系统对话框重试。关窗退出客户端，Host 继续处理收到的任务。

遵循 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)。启动时显式指定唯一来源。使用临时[会话](https://www.electronjs.org/docs/latest/api/session)，仅加载根页面与同源资源。启动设置不得包含凭据、路径、查询参数或片段。本机回环以外必须使用 HTTPS。渲染器启用沙箱和上下文隔离，不开放 Node、预加载脚本、IPC 桥或 webview。通过 [WebContents](https://www.electronjs.org/docs/latest/api/web-contents) 禁止跳转、其他页面导航、开新窗口、下载、权限申请及外部链接处理。无应用菜单、系统命令集成、模型 SDK、后台服务和 Host 生命周期控制。网页标准输入框沿用浏览器要求的用户主动选择。

## 运行与验证

使用 Node.js 22.18 及以上版本。在本目录执行下列命令。桌面端的依赖和锁文件独立于根工作区。

```sh
npm ci
npm run runtime
npm test
CHAT_ORIGIN=http://127.0.0.1:4320 npm start
```

先单独配置并启动 Host。远程服务使用完整 HTTPS 来源。个人访问密钥只在工作台输入。启动环境不应含有模型凭据。应用没有默认服务器，也不保存账号。

`npm run verify` 使用 [Playwright Electron](https://playwright.dev/docs/api/class-electron)、临时测试来源、独立 Chromium 页面和合成文本。可设置 `VIBEONE_BROWSER=chrome` 使用已有浏览器，或运行 `npx playwright install chromium`。请使用系统沙箱正常的桌面环境。验证两端共享数据，关窗后服务继续可用，渲染器无法另开窗口或离开指定来源。

`npm run package` 使用 [Electron Packager](https://github.com/electron/packager) 为当前系统和架构生成本机应用包，输出到 `dist/`。通过受控启动器向可执行文件提供 `CHAT_ORIGIN`。包内只包含桌面壳与图标资源。签名、公证、企业分发与运行时更新仍由发布流程负责。

运行 `npm run verify -- --packaged` 可复验打包后的应用。可选的 `--host` 检查需要已启动的测试 Host，设置 `CHAT_ORIGIN=http://127.0.0.1:端口` 与 `CHAT_VIEWER_FILE`，后者指向只允许当前用户读取的临时密钥文件。检查拒绝非只读账号，仅登录、验证工作台、关闭桌面并确认浏览器仍能访问。切勿使用正式凭据。

Apple 芯片的 Mac 可用以下命令启动本地生成的应用。

```sh
CHAT_ORIGIN=http://127.0.0.1:4320 ./dist/VibeOne-darwin-arm64/VibeOne.app/Contents/MacOS/VibeOne
```
