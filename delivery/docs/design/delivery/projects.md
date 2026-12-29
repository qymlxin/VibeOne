# Adding a project to a company instance

A company uses one identity directory and explicit project permissions. Inspired by [Plane](https://github.com/makeplane/plane), [GitLab direct membership](https://docs.gitlab.com/user/project/members/) and [Keycloak identity brokering](https://www.keycloak.org/docs/latest/server_admin/). Instances stay isolated between companies. Granting access to an existing account changes only the new project's membership. It does not copy roles from another project.

## Workspace

Keep the four setup steps. The project step offers two explicit destinations, a separate company instance by default and a new project on an existing instance. When adding a project, the final review lists every member's ID, display name and proposed role. Check individual accounts to reuse. Unchecked members will be new identities. Clear consent when an ID, role, name or destination changes. Project exports have a distinct extension, description and host command. Switching modes must preserve common fields. Keep small screens scrollable with the footer reachable and use the established focus and theme colors. Test keyboard toggles, duplicates, mode changes, downloads, correction and mobile fit.

## Host authority

The new file wraps the validated setup template with an explicit set of existing IDs. The host never guesses reuse and never reassigns a project invitation to a different project. Unknown reuse, a local invitation ID, a duplicate new account or any live or historically occupied project code blocks creation. Resolve the existing identity kind and enumerate every resulting grant before activation. Keep issuer and subject mappings, existing secrets and every active project unchanged. Generate fresh references and values for new identities and services. Do not export secret contents. The UI performs no identity lookup or configuration mutation.

Approval binds the plan and current instance configuration. Under the shared service lock, recheck the configuration, historical partitions and credential filenames, validate the complete next instance and write an immutable operator record before replacing the configuration atomically. Preserve failed attempt records. Roll back an unused addition by restoring the pre-change configuration from the controlled backup after confirming there was no activity. Do not reassign a project with historical data. Test stale approvals, concurrency, account collisions, inactive project records, SSO and API isolation across a restart.
