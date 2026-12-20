# Enterprise login and subject mapping

[Backstage identity resolvers](https://backstage.io/docs/auth/identity-resolver/) separate authentication from catalog identity. Follow [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0-final.html) and the [openid-client code flow example](https://github.com/panva/openid-client/blob/main/examples/oidc.ts) to identify an existing member, with issuer and subject as the identity boundary. Apply [OAuth security guidance](https://www.rfc-editor.org/rfc/rfc9700.html) for redirect and code handling.

One optional HTTPS issuer per enterprise instance. Use a confidential client, discovery, authorization code, S256 PKCE, one-time random state, nonce and a browser-bound five-minute login attempt. The library verifies the ID token including the signature, issuer and audience. Request only openid and discard upstream tokens. Never log codes or secrets. Login returns to the same origin and a constrained workspace fragment.

An account has either one exact subject or a key reference. No email matching, automatic enrollment, group-derived admin roles or key fallback for an SSO-only user. Keep the existing project checks. Re-evaluate mappings before switching issuers. Sign-out revokes the local session. Restart clears pending attempts and sessions. This provider has no connection to coding SDK credentials.

The centered private entry shows the configured identity provider first, an optional secondary local-key path and neutral inline errors. A provider error offers retry. Neither the provider nor a password field appears in the demo. Test #enterprise at laptop and 320 px, keyboard navigation, both themes, error recovery and optional local login before implementation.
