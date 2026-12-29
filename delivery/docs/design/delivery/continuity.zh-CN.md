# 身份切换、持续服务与隔离检查

共享设备可能同时打开多个页面。沿用已验证的登录与项目界面、尺寸、配色、焦点顺序和状态。一处退出时其他标签页移除全部私有内容和未提交的表单；再次登录后为当前账号独立读取工作区。接入前复查已有的 #access 和 #enterprise 页面。浏览器测试要在双标签页中从可编辑成员切换到只读成员，并拒绝携带新 Cookie 的旧操作。

每次登录分配独立的公开会话版本。私有缓存键包含该版本，使用 Cookie 访问项目或退出时校验。版本本身不授予访问权。通过[同源广播](https://developer.mozilla.org/en-US/docs/Web/API/Broadcast_Channel_API)通知重新校验，不传递用户信息和凭据。恢复焦点与定时校验作为补充。敏感数据禁止缓存，按 [OWASP 会话管理建议](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)在登录时轮换不透明会话。

按已验证的身份实施 [Fastify 限流](https://github.com/fastify/fastify-rate-limit)。未知凭据共用地址计数，代理后的正常账号、机器凭据、健康检查和一批错误登录互不挤占可用请求。默认不信任转发的客户端地址。

移除停用项目不能阻断租约过期处理或其他项目投递。保留过期工作审计，不联系已移除的订阅方。外部操作前再次核对策略。用索引判断有无未结事件。共享评审记录时排除检出中子目录里的私钥。
