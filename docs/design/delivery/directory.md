# Project membership and invitations

[GitLab project members](https://docs.gitlab.com/user/project/members/) distinguish access paths and time-limited invitations. [Keycloak administration](https://www.keycloak.org/docs/latest/server_admin/index.html) separates session control and authorization. Follow [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) on random, short-lived, single-use codes. The user presents a code in the sign-in form, never in a URL.

## UX before wiring

Add Members to Project administration, using the existing split navigation and compact page header. Show enabled, pending, expired and suspended accounts, role chips and origin. Search by name, ID and role. Permanent configuration and SSO bindings remain read-only. One primary invite action for project admins. A modal confirms the precise roles, warns about resets, and shows a copyable code once. Preserve the user's focus, explain expiry, show retry on failure and provide an empty state. Disabled accounts retain their history. Never render a secret in the list or in a toast.

The existing sign-in panel offers an invitation flow, with an explicit action to save the new personal key before continuing. No browser storage. Test the #members study with dummy codes, keyboard, 320–1440 px, dark and light, repeated clicks, error recovery, copied state, role edits and suspension. On a private server test separate browser contexts, revocation, login, reload and project isolation.

## Service contract

Each invitation creates a unique local identity for one project. Only configured administrators may issue it, only for non-admin roles. Default to disabled for enterprise SSO and demo servers. An operator may enable or disable local invitations for each private project. Authentication keys and single-use codes have 256 random bits. Only SHA-256 digests are stored. Codes expire in 24 hours. Rate-limit exchange, return only the newly generated key and never send a message automatically. Losing the one-time response requires an explicit reset. Activation is atomic and rejects expired or repeated exchanges.

Version-check every change. Revoke browser sessions on role changes, suspension and reissue. Suspension and reset invalidate old codes and bearer keys as well. Keep configuration identities separate from the managed directory. Restore suspends managed identities until a trusted administrator reissues codes. Audit actor, subject and decisions without credential material. Preserve attribution and allow assignment handoff. Do not start queued work under lost authority.
