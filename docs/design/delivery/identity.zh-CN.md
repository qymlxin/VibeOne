# 企业登录与身份映射

[Backstage 身份解析器](https://backstage.io/docs/auth/identity-resolver/) 将登录与目录身份分开。依据 [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0-final.html) 和 [openid-client 授权码示例](https://github.com/panva/openid-client/blob/main/examples/oidc.ts)，按签发者和主体标识匹配已有成员。遵循 [OAuth 安全建议](https://www.rfc-editor.org/rfc/rfc9700.html) 处理跳转与授权码。

每家企业实例可选一个 HTTPS 签发者。使用机密客户端、发现、授权码、S256 PKCE、一次性随机 state、nonce 以及绑定浏览器且五分钟内有效的登录尝试。通过库验证 ID Token 签名、签发者和受众。仅申请 openid，用后丢弃上游令牌。禁止记录授权码和密钥。登录仅返回当前源的受限工作台片段。

每个账号使用唯一的主体标识或密钥引用。不按邮箱匹配，不自动注册、不按外部组赋予管理员，也不为企业单点登录账号提供密钥降级路径。沿用项目成员检查。更换签发者前重新核对映射。退出回收本机会话，重启清除未完成登录和会话。企业登录与编码 SDK 凭据完全分离。

私有入口居中，优先展示已配置的企业身份提供方，可选次级本地密钥入口。错误以内联文案说明并允许重试。演示不显示身份提供方或密钥框。实现前检查 #enterprise 的桌面与 320 像素界面、键盘、双主题、错误恢复和可选本地登录。
