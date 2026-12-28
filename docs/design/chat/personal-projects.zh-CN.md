# 个人项目管理

[English](personal-projects.md) · [交互原型](personal-projects.html) · [个人应用](personal-quickstart.zh-CN.md) · [手动启动](personal-launch.zh-CN.md) · [迁移前的项目空间](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/project-spaces.md)

## 范围与参考

沿用原版的稳定项目标识、会话与成员上下文隔离、可恢复归档。参考 [GitLab 项目导航](https://docs.gitlab.com/user/project/working_with_projects/) 区分使用中与归档列表，参考 [GitHub 的归档管理](https://docs.github.com/en/repositories/archiving-a-github-repository/archiving-repositories) 设计明确的恢复操作。结合 [code-server 工作区选择](https://github.com/coder/code-server/blob/main/docs/FAQ.md) 将目录选择保留为独立操作，创建项目不会授予文件权限。

只有通过 `vibeone-local serve DIR` 或[桌面模式](desktop-grants.zh-CN.md)启动的 Unix 个人 Host 的所有者可管理项目。默认 VO 保持原配置和名称。环境变量显式配置的本地 Host 即使名字相同也不开启此功能。企业项目成员仍由运维配置。设备和插件无权管理项目。不会生成分享链接、触发网络连接、接触模型密钥、启动 SDK 或增加原生权限。

## 交互

在项目切换器打开「管理个人项目」。标明固定的默认工作区，将归档项目单列。填写名称创建空项目，展示项目 ID 和执行节点密钥文件名，不返回密钥内容。新节点由操作者独立配置，不会自动关联目录或模型账号。

支持行内改名、归档二次确认、恢复、刷新和错误重试。归档前提示会撤销该项目的设备配对。仍在执行或排队的工作须先结束或取消。沿用现有弹层与键盘交互，关闭后焦点返回入口。仅保留一个滚动区，320 像素和暗亮主题下文字可折行。切换器保持挂载，避免与管理面板叠绘。品牌图形保持原样。

无需重新登录即可刷新个人资料，创建和恢复后打开目标项目，归档当前项目后返回 VO，改名时保留当前会话。草稿、缓存、桌面工作区与插件注册以项目 ID 隔离。外部修改后重新核对资料。写入成功后若资料刷新失败，仅重试刷新。

## 协议与持久化

- `GET /v1/me` 仅为个人模式返回 `personalProjects: true`，将未归档项目追加为管理员项目。显式配置和 Go Host 的返回格式不变。
- `GET /v1/personal/projects` 返回 `{projects:[{id,name,archived,revision}]}`，不含 VO。仅接受所有者 Bearer，禁止查询参数与请求体。
- 同路径 POST 要求严格匹配的 Origin、JSON 与 UUID Idempotency-Key。请求为 `{action:"create",name}`、`{action:"rename",id,revision,name}`、`{action:"archive",id,revision}` 或 `{action:"restore",id,revision}`，返回 `{id}`。同一回执键仅允许完全相同的内容重试。重名、版本冲突或仍有执行与排队任务时返回 409。名称须去除首尾空白、长度 1 到 120 个 Unicode 字符，不含控制符，转小写后与所有项目含归档及 VO 唯一。
- 标识为 `P` 加 32 位小写十六进制。`vo_personal_projects` 保存 ID、所有者、名称、归档状态、从 1 递增的版本与独立节点凭证摘要。同时创建固定管家。管理回执单独存储。在同一 [SQLite 立即事务](https://www.sqlite.org/lang_transaction.html) 中核验身份并执行操作，避免并发归档导致越权。
- 使用[相对目录句柄打开](https://docs.rs/rustix/latest/rustix/fs/fn.openat.html)，在经验证的 0700 所有者目录独占创建 `node.<id>.key`，拒绝跟随符号链接，要求权限 0600、单一硬链接并同步写入。保留 `owner.key`、`node.key` 和 `host.json`。先写文件再提交数据库，意外退出时可能遗留无效文件。仅凭文件名无法注册项目或取得权限。
- 归档保留会话、成员上下文、历史和节点密钥，移除设备授权及临时节点在线状态。所有路由拒绝归档项目访问。恢复时不恢复旧配对，不启动节点。

## 验证

只用临时个人目录和合成浏览器账号。验证权限与文件异常、显式配置隔离、重复请求、版本冲突、忙碌队列、节点和项目隔离、设备撤销、工作区及草稿保留、重启、窄屏暗亮布局和键盘操作，无需真实工作区或模型账号。
