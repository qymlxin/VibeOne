# VibeOne 桌面接入端

[English](README.md) · [Host 决策](../../docs/adr/0004-chat-hosts.zh-CN.md) · [工作台与原型](../../docs/design/chat/workbench.zh-CN.md) · [迁移验收与恢复](../../docs/design/chat/desktop-acceptance.zh-CN.md)

## Apple Silicon 本机桌面应用

请阅读[首次使用指南](../../docs/guides/personal-desktop.zh-CN.md)。打开 **VibeOne-macOS-arm64.dmg**，将最外层 **VibeOne.app** 拖到「应用程序」并从那里打开。应用管理 4331 端口上的 Rust Host，通过私有管道验证本次启动，仅允许本次聊天窗口接入。核对项目和目录后默认只读。0.5.1 可对选择的 Git 工作副本[单独确认本次写入](../../docs/design/chat/personal-write.zh-CN.md)。[需求空间](../../docs/guides/requirements.zh-CN.md)无需启用模型。由 Codex 官方运行时使用默认本机认证。Claude 需主动安装 SDK 并在每次启用时填写开发者密钥。退出应用会停止执行进程和 Host。不会导入服务端配置。

参见[构建与核验](../../docs/guides/chat-build.zh-CN.md)。应用使用临时签名，没有 Developer ID、Apple 公证或自动更新。更换启动方式前请退出并备份共用的个人数据目录。

## 可选的连接工具

需要额外接入方式时，从 DMG 完整复制 [VibeOne Connect](distribution/README.zh-CN.md) 文件夹。保留里面的 `runtime`。只需下载一个镜像。

- 连接已部署的服务时，双击 **Connect to Server.command**，输入 HTTPS 地址。打开后再登录。直接回车取消。该入口只启动独立客户端，不启动 Rust 服务，也不继承主应用的模型权限。
- 在本机使用浏览器时，先退出主应用，双击 **Start Local Web.command**。[本机网页启动器](../../docs/design/chat/personal-launch.zh-CN.md)会启动独立的 Rust Host 并打开桌面客户端。

保持终端开启。私下打开 `~/VibeOne-personal-v1/owner.key`，将个人访问密钥输入登录页。不要把数据目录放入共享工作区。浏览器可访问 `http://127.0.0.1:4331`。端口占用时停止启动，指定其他 `VO_PERSONAL_PORT` 会改变来源和本机目录绑定。关窗后 Host 继续运行。请先完成任务并保存编辑草稿，然后在启动终端按 Ctrl+C 停止。重新双击即可再启动。连接工具不含模型凭据、执行节点和旧历史。要执行排队消息，请单独配置[官方 SDK 节点](../../docs/design/chat/execution-node.zh-CN.md)。启动桌面和 Host 无需另装 Node.js。

## 本机网页模式的数据与启动

默认启动器保留 Host 的 SQLite 历史，聊天窗口使用临时浏览器存储。私人 Mac 如需[保留本地设置与应用记录](../../docs/design/chat/personal-retain.zh-CN.md)，请选 **Start Local Web and Keep Data.command** 并在每次启动时输入 `KEEP`。此模式固定使用回环端口 4331，将指定外观偏好、随手记和事项看板明文保存在 `~/VibeOne-personal-v1/desktop-local-data.json`，请勿记录密钥。每次仍需登录和批准插件。正常退出会保存已提交的修改，并停止本次启动的 Host。异常退出可能丢失本次改动。已启用收起到托盘时，隐藏窗口会保留进程。

## 从源码启动独立客户端

从仓库根目录运行下列命令。先按[个人 Host 指南](../../docs/design/chat/local-host.zh-CN.md)或[团队 Host 指南](../../docs/design/chat/server-host.zh-CN.md)启动当前版本并提供聊天 Web 页面。Rust、Git 和 Electron 需要 Unix 环境。本机已验收 macOS arm64。请使用已知可信的 Host 和不含模型凭据的启动环境。

```sh
npm run desktop:prepare
CHAT_ORIGIN=http://127.0.0.1:4320 npm run desktop
npm run desktop:test
npm run desktop:bundle
```

登录后按 ⌘/Ctrl J 或点页头「本机工具」。先在会话下通过系统选择器添加受信目录，再按项目启用插件。会话之间会分别记住本机目录。收起面板保留标签，退出、停用插件、切换目录或会话会释放对应工具，未保存的修改请先处理。

默认关闭窗口即退出桌面。可在「本机插件 → 本机偏好设置 → 启用收起」确认开启本次运行的[托盘模式](../../docs/design/chat/desktop-tray.zh-CN.md)。收起会保留登录和终端，可从系统托盘或 macOS 菜单栏重新打开、查看诊断计数或退出桌面。独立 Host 继续运行。切换项目或账号会清除设置。收起不会锁定会话，桌面通知权限仍关闭。

本机区域内点加号或按 ⌘/Ctrl K 查找已启用工具和打开的标签。打开两个标签后点「分栏」固定当前标签，宽度低于 740 像素时上下排列。分隔条可拖动、按方向键调整、双击平分，点「单栏」恢复。面板可展开至整窗，按 Escape 返回。插件管理页提供目录自检，以及本机外观、目录树与终端选项。插件配置对新标签生效。详见[任务审阅与按键](../../docs/design/chat/desktop-tasks.zh-CN.md)。

| 工具                                                       | 权限与限制                                                                                                                                                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 文件                                                       | 每次读取一个目录，搜索相对路径或文本，预览上限 256 KiB。[文本产物](../../docs/design/chat/artifacts.zh-CN.md)以私有明文保存在本机。仅在可信个人系统账号使用。                             |
| 变更                                                       | 查看最近 20 条提交、暂存和工作树补丁。链接工作树和标准吸收式子模块可点「关联主仓库」，在系统选择器中单独授权必要的 Git 元数据。停用变更插件会解除这些关联。过滤隐藏、生成及疑似机密名称。 |
| [编辑](../../docs/design/chat/edit.zh-CN.md)               | 单独启用。输入相对路径或从搜索进入。点击「预览差异」核对待保存内容。写入需原生确认，冲突时保留草稿。                                                                                                  |
| [文件操作](../../docs/design/chat/desktop-review.zh-CN.md) | 经逐次确认，在已有目录新建 UTF-8 文本、用获准的外部编辑器打开，或将本人持有的文本移入本机恢复区。限 256 KiB。恢复区须在同一文件系统，仅在原路径空闲时还原。清除应用数据前请先恢复。       |
| 快照对比                                                   | 记录文本快照或打开完整的产物副本，与当前文件对比。确认后逐文件替换，写入前必须先留存备份。每目录明文副本与备份合计限 50 份。                                                              |
| 图片预览                                                   | 预览 PNG、JPEG、WebP、GIF。限 2 MiB、4,194,304 像素、单边 4096 像素。Rust 工具生成不含源元数据的静态 PNG，预览单边最多 1024 像素。                                                        |
| [文档阅读](../../docs/design/chat/desktop-reader.zh-CN.md) | 阅读 Markdown、按文本和 Markdown 处理的 MDX、简化排版的 HTML 和图片模式的 SVG。可切换源码，点选支持的相对链接后重新读取。上限 256 KiB。不执行脚本或加载外部资源。                         |
| 本机任务                                                   | 手动开始、结束记录 Git 可见文件。每目录最多三条记录。查看保存的差异，逐项还原完整文本。增删路径另需启用文件操作。其他人的改动也可能在内，本机记录无法认定模型改了哪些文件。               |
| 终端                                                       | 每个标签一个 Shell，最多八个。用户权限可越出目录。禁用登录脚本，环境受限。关闭标签后自行脱离的守护进程仍可能运行。                                                                        |
| 网页                                                       | 独立临时浏览会话，仅限 HTTP(S)。不共享聊天登录，系统浏览器打开另需确认。每个标签可手动添加 50 条批注，关闭即清空。                                                                        |
| [项目技能](../../docs/design/chat/desktop-skills.zh-CN.md) | 列出当前目录的技能与打开单份 SKILL.md 分别需要授权。仅查看不超过 64 KiB 的原文，不执行技能，不扫描厂商账号。                                                                              |
| [本机提醒](../../docs/design/chat/desktop-alerts.zh-CN.md) | 启用插件后另行确认观察当前对话。仅已观察到的变化会更新本机面板和单独开启的托盘。标记不含消息详情，执行结束不代表成功。                                                                    |

离线工具视图与网络聊天视图分开。聊天页能发送会话、外观、执行与待办状态提示以及面板切换请求，收不到本机数据。打包的本机插件共享一个可信视图，不能互相隔离。只允许构建时审核过的包。可通过 `VIBEONE_APPS=files,changes npm run desktop:bundle` 只构建选定插件。完整名称为 files、changes、editor、fileops、compare、image、reader、skills、tasks、terminal、browser、alerts。普通桌面壳不含本机工具。网页和手机不因连接同一 Host 获得这些权限。AI 执行目录由[独立节点配置](../../docs/design/chat/session-roots.zh-CN.md)控制。

macOS arm64 输出在 `clients/desktop/dist/workspace/VibeOne-darwin-arm64/VibeOne.app`。通过显式 CHAT_ORIGIN 启动。构建当前 Web 和调试版 Rust Host 后，可在本目录执行 `node verify-tools.mjs --packaged` 与 `node verify-workbench.mjs --packaged`。测试以临时目录和模拟的系统确认运行。

## 基础桌面壳和窗口边界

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
