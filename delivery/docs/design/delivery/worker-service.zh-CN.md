# 在隔离 Linux 主机上安装已核对的执行器

[执行器方案](worker-setup.zh-CN.md) · [本地预演](worker-check.zh-CN.md) · [SDK 验收](sdk-acceptance.zh-CN.md)

企业需要在退出终端后继续执行任务，同时隔离平台服务、发布凭据和运维个人账号。一个项目使用一台专用主机、一个独立系统账号。保留原有页面方案。主机命令只在新的私有目录生成文件，不代安装、启停、设为开机运行或产生费用。

## 参考与边界

参考 [GitLab Runner 服务管理](https://docs.gitlab.com/runner/configuration/init/) 和 [GitHub Actions 执行器单元](https://github.com/actions/runner/blob/main/src/Misc/layoutbin/actions.runner.service.template)的生命周期。直接使用 [systemd 执行环境与文件凭据](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)和[服务类型](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)。仅运行 VibeOne 执行器。编码接口仍只有 [Codex SDK](https://github.com/openai/codex/blob/main/sdk/typescript/README.md) 与 [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript)。客户在可信主机安装锁定依赖。不分发厂商可执行文件、不包装引擎、不模拟环境、不更换厂商地址或增加后备通道。

## 本地生成与复核

运维独立提供项目、规范 HTTPS 来源、准确的引擎集合和只读或编辑策略，与管理员交接的非演示方案核对。拒绝格式错误、重复或不匹配的选项。生成标准化方案，在各单元中固定对应文件的 SHA-256。读取、校验和解析使用同一份字节。任何后续变更，包括更改编辑权限，均阻止启动，需复核并成套重新生成。来源可信仍依赖独立核对和主机权限。

程序、凭据、可信 Git 源和持久检出均使用固定位置。Node 仅可选两个固定路径。可以单独启用平台私有证书机构和有限的差异预览。凭据通过服务管理器加载，环境配置仅引用文件路径，按所选引擎提供相应 API 密钥。系统与源仓库只读，隐藏个人目录，临时目录隔离。同一服务账号可读的文件仍有暴露可能，源仓库不得包含凭据，网络和主机应另行隔离。

## 分步验收

第一项在隔离网络命名空间检查仓库，第二项仅用只读请求核验平台策略。只有第三项启动轮询，可能领取任务并产生厂商费用。启动时再次检查本机与平台。不自动重启，只有正式执行器可由运维另行设为开机启动。在一次性 Linux 环境以合成凭据、空队列和回环平台验证。覆盖更改方案、缺失密钥、策略冲突、优雅停机、服务限制与源仓库不变。实测不发起付费 SDK 任务。

## 管理员交接

保留引擎选择和文件下载。在主机验收标题下提供**终端**与 **Linux 服务**两个带选中状态的按钮，默认终端。服务模式先说明工具和前提，下载当前真实 HTTPS 方案后显示一条可选中的生成命令。项目与 HTTPS 来源依赖独立主机变量，只有经过验证的项目编号、官方引擎和当前策略可以影响示例。选择变化、下载失败或刷新无效时隐藏命令。页面不录入凭据、不执行命令。

沿用现有三步布局、图标与提醒色，分别说明离线检查、平台核验和可能计费的正式执行器。提供单元名称、核对要点和本地指南路径。长命令换行，键盘可以选中文字并能看清焦点。接入前在 320 到 1440 像素、明暗主题验证就绪、只读、演示、非 HTTPS、未配置、过期、错误和加载状态。
