# 本页执行提醒

[English](notify.md) · [交互原型](../../../prototype/delivery/chat-notify.html) · [原通知设计](https://github.com/qymlxin/VibeOne/blob/2820a8a/docs/notifications.md)

长时间执行时，用户可以通过聊天命令面板中的可选插件开启后台提醒。沿用原项目将本地开关和浏览器授权分开管理的做法，参考 [Zulip 桌面提醒](https://zulip.com/help/desktop-notifications)区分标签页提示和浏览器通知。开关仅在当前打开的项目标签页生效。加载插件、恢复信任、切换项目或刷新页面时默认关闭。

## 交互设计

沿用命令面板的宽度、标题、关闭按钮、分隔线和主操作。“切换本页提醒”上方用圆点和文字展示当前开关状态、隐私说明及等待首个快照、空闲、观察中或订阅失败等状态。第二行单独展示浏览器权限和操作按钮。仅当用户[点击请求按钮](https://developer.mozilla.org/en-US/docs/Web/API/Notification/requestPermission_static)时申请权限。等待时禁用重复请求并播报状态，30 秒未完成允许重试。拒绝、浏览器不支持或申请失败时提示改用标签页标题。可手动刷新权限，也在窗口重新获得焦点时读取。插件不会自行更改站点授权。

沿用宿主明暗主题的中性色、次要说明文字和键盘焦点环。窄屏允许状态行和次级控件换行，状态更新时向读屏软件播报并保持当前焦点。原型仅模拟权限选择。打包前使用 Chrome 检查两套主题、窄屏、键盘与失败状态。

## 接口与限制

通过项目目录安装已审核的 App 0.1 包。仅请求 `activity.read`，宿主提供当前项目的 `workbench.snapshot()` 和 `workbench.subscribe()`。有效快照仅含 `{ sessions: [{ id, active }] }`，分别表示不含业务语义的会话标识与是否正在执行。此接口不传递会话标题、消息、草稿、模型详情或用户资料。开启时订阅并用首个有效快照建立基线。跳过不可用快照。会话消失、新出现或已经空闲均不提醒。仅当同一会话先处于执行中，再变为空闲时提醒。执行结束包括完成、取消和失败，提醒不表示执行成功。

收到快照时检查[标签页可见性](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event)，前台也更新基线。后台多条同时结束时只提示一次“VibeOne · 执行已结束”，无正文。每次提醒前重新检查权限。未授权、浏览器不支持或 [Notification 构造](https://developer.mozilla.org/en-US/docs/Web/API/Notification/Notification)失败时使用通用标签页标题。返回前台、关闭开关或停用插件时关闭自己创建的通知，只有标题仍归插件控制时才还原。卸载时取消订阅、移除监听器并忽略尚未完成的回调。

插件无持久化、网络请求、Service Worker、推送、模型访问或原生桥接。浏览器后台限速或休眠可能延迟或错过状态变化。页面关闭后不会提醒。在多个标签页分别开启时可能重复提醒。停用插件不影响聊天操作和浏览器的站点授权。使用 SDK 运行时验证激活、首个快照、前台事件、重复快照、拒绝与撤销授权、标题恢复、迟到回调、更新失败和卸载清理。
