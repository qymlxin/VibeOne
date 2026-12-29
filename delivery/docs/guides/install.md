# Install a VibeOne workspace

[简体中文](install.zh-CN.md) · [Workflow](workflow.md) · [Connections](integration.md) · [Deploy and recover](operations.md) · [Compose and Helm planner](installer.md) · [Linux service](host-install.md)

For a workspace hosted directly on Linux under systemd or PM2, [recheck service account access](host-install.md#recheck-access-after-every-configuration-change) after any offline configuration activation or rollback and before restarting.

## Pick a starting point

Run commands at the delivery module root (`delivery/`) with Node.js 22.18+ and npm 10. The service uses `node:sqlite`, which can print an experimental warning on Node 22. Git is needed on the separate coding worker. Do not copy desktop data into the service.

```sh
npm ci --ignore-scripts
npm run build
```

- For a guided sample, run `npm start -- --demo`, open [127.0.0.1:4317](http://127.0.0.1:4317/) and select the populated project or the empty lab. It listens on loopback, signs in automatically and keeps changes in `.data/demo.sqlite`. Anyone with local access can use this demo. Its credentials, tasks and endpoints are examples. Do not publish the demo or enter private data. To try another dataset, start with a new `VIBEONE_DATA_DIR`.

- For a private local trial, run `npm start`, open [127.0.0.1:4318](http://127.0.0.1:4318/) and use the key in `.data/owner.key`. The database is `.data/delivery.sqlite`. For a team start with the next section. Stop a foreground process with Ctrl+C.

## Create a company instance

Use one instance per company, with a dedicated data directory and credentials. Multiple projects can share the company identity directory. The following creates one new private directory and prints paths and feature counts. Remove optional switches for integrations you will not use.

```sh
npm run instance:init -- --dir .vibeone/company --project SHOP --name Orders --owner Owner --runner --intake --alerts --metrics
npm run instance:check -- --dir .vibeone/company
npm run instance:start -- .vibeone/company
```

Visit [127.0.0.1:4318](http://127.0.0.1:4318/) as `owner` with `.vibeone/company/secrets/VIBEONE_OWNER_KEY`. Keep this credential private. `instance:init` refuses an existing directory. Reuse `instance:start` to restart. `data/` is the state, `project.json` holds policy and secret names, `secrets/` holds one file per secret. Never put the instance in a source bundle or send keys in tickets.

## Create a team pilot from a template

Administrators can open the new instance wizard in [Integrations](http://127.0.0.1:4317/#/VO/integrations). Fill in the project, team and connections, review the summary and choose Download template. Copy the file into the delivery module root (`delivery/`) on the installation machine and follow the displayed commands. Drafts stay in the browser. Your current project is unchanged.

Alternatively start with the [sample template](../../deploy/examples/company.setup.json) or a private copy. Keep the file outside Git. The example has six accounts, independent reviews, required prototypes and optional connectors. Review every member and destination. Replace or remove the sample GitHub project and HTTPS health address before connecting anything. Run the preview first. Use a new directory only after confirming the planned roles, service switches and credential filenames.

```sh
npm run instance:plan -- --from deploy/examples/company.setup.json
npm run instance:init -- --from deploy/examples/company.setup.json --dir .vibeone/SHOP
npm run instance:check -- --dir .vibeone/SHOP
npm run instance:start -- .vibeone/SHOP
```

Preview is offline. It prints the proposed settings, including names and endpoints. Protect the terminal output. Initialization writes new independent values under `secrets/` and maps each account to a filename in `project.json`. Supply each person only their own value through your secure credential channel. A copied template never reuses those values. The setup file accepts plain UTF-8 JSON up to 64 KiB and 32 accounts with one role each. The account ID starts with a lowercase letter and uses up to 32 lowercase letters, digits or underscores. Keep optional services disabled until needed. Only manual non-production delivery with one HTTPS probe is available through this template. For managed environments and other integrations use the [connection catalog and offline host check](connections.md).

## Configure the team

Edit the generated `project.json` offline. The [complete example](../../deploy/examples/project.json) uses reserved example domains and placeholder IDs. Copy only the blocks you need. All configured secrets must exist even when a provider is offline. Each project ID must have 2–12 uppercase letters or digits starting with a letter. IDs are durable keys. Renaming a project selects a different data partition. Never reassign a former user ID to another person.

1. Add a row in `users` with a unique `id` and exactly one of `key` (personal credential reference) or `subject` (stable OpenID Connect `sub`). In each project add `members` with the same `id`, a display name and roles. Membership is explicit. Each project needs an administrator. System actors such as `pipeline`, `system-runner`, `system-ci`, `alertmanager`, `recovery` and built-in `channel-*` IDs are reserved.

2. Use a secret manager or generate an independent random value per personal key, webhook secret, worker token, metrics key, incoming key and outgoing signature. Use 32 or more characters with no whitespace. Secret references use 3–100 uppercase letters, digits and underscores, starting with a letter. Never share these values with upstream accounts. Keep upstream tokens restricted to the exact service.

```sh
(umask 077 && set -C && openssl rand -hex 32 > .vibeone/company/secrets/SHOP_REVIEWER)
```

3. For enterprise sign-in, register the exact redirect URI `https://delivery.example/api/oidc/callback` for your own origin. Configure one HTTPS issuer with discovery, a confidential client and `client_secret_basic` or `client_secret_post`. Use the provider’s exact subject for this client. The authorization-code flow uses PKCE and requires an ID token. No email matching or automatic membership. Verify a test account before retiring any recovery key.

4. Enable `separateReviews` and provide independent reviewers before real delivery. Run `instance:check` and restart for changes, including secret rotation. Sessions are held in the service for up to eight hours and cleared on restart. Verify sign-in, roles, an intake and a read-only probe in a non-production project first.

## Environment configuration

For mounted configuration, use `npm start` with explicit paths. Keep `--instance` separate from these path variables. Omit `VIBEONE_SECRETS_DIR` only when providing each reference through a process variable such as `SHOP_OWNER` or a file pointer `SHOP_OWNER_FILE`. A mounted secret directory is authoritative and uses the bare reference name as the filename.

```sh
export VIBEONE_CONFIG="$PWD/.vibeone/company/project.json"
export VIBEONE_SECRETS_DIR="$PWD/.vibeone/company/secrets"
export VIBEONE_DATA_DIR="$PWD/.vibeone/company/data"
npm run instance:check -- --config "$VIBEONE_CONFIG" --secrets "$VIBEONE_SECRETS_DIR"
npm start
```

A remote deployment requires your real `VIBEONE_ORIGIN` with HTTPS, including a non-default port when needed, and no trailing slash or path. `VIBEONE_BIND` and `VIBEONE_PORT` control the internal listener. Terminate TLS on a trusted reverse proxy and preserve the public `Host` and `Origin`. See [operations](operations.md), the [deployment planner](installer.md) and [Linux service](host-install.md).

## Invite project members

In a private instance an administrator opens Members under Project administration. Enter a name, check roles and share the resulting invitation with the intended person over a private channel. Verify the recipient separately. Each code is valid once for 24 hours. The recipient chooses the invitation option on the login page and saves their personal key in a password manager before continuing. An interrupted response requires a new invitation. Keys never appear in the roster or in the audit log.

`localInvitations` is optional per project. Default enabled without OIDC, disabled with OIDC and always disabled in the demo. Setting it to `false` blocks local project access while disabled. Suspensions and resets permanently revoke the old credentials. Only preconfigured administrators manage invitations. Project invites cannot add administrators. Up to 500 project accounts, including suspended accounts, can be recorded. Each has an immutable ID. Manage configuration and enterprise identities at the installation or issuer. Use individual enterprise identities and an independent identity administrator when enforcing separation of duties.

Role changes sign out existing browser sessions. Suspensions and resets also revoke outstanding invitations and bearer keys. Retain attribution, reassign pending work and review any started agent operations. After restoring a data snapshot all invited identities require reissue. Sign in with a configured administrator to do so. [Design and verification](../design/delivery/directory.md).

## Add a project to the same company

Start **集成与插件 → 新实例向导 → 已有实例增设项目**. Set a new project code, team, review policy and optional services. On the final page mark only verified company IDs for reuse, including mapped SSO accounts. Roles are project-specific. Unchecked IDs create new local login keys. An ID from a project-only invitation cannot be shared. The wizard never reads another project's identities. Compare every ID and grant to your identity directory. Changes to setup fields clear the selection.

Download the project template and move it to the deployment host privately. Run a preview on the actual instance. The first project and any other existing projects keep their policies. Resolve every conflict. Back up the instance, stop the service and repeat the preview before adding. Inspect the grants and replace the sample approval with the exact reviewed digest.

```sh
D=.vibeone/company
F=./vibeone-SHOP.project.json
npm run -s projects -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s projects -- add --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

Follow the [restart and verification steps](connections.md). Verify that shared identities see the new project and its roles and that newly created identities have no access to other projects. File references for newly issued logins are listed in the host preview. Protect the private records under `project-history/`. The record identifies an attempted addition. Verify the installed configuration before assuming success. A project code already in storage cannot be reassigned. Only restore a pre-addition configuration backup after confirming the project has not been used.

## Check a new project before handover

Open **集成与插件 → 交付自检** as a project administrator. Or call `GET /api/projects/{project}/readiness` using the existing member authorization. This read-only check contacts no vendor or infrastructure. It leaves `/healthz` and `/readyz` independent. Sample reports always have `demo: true`. A saved report contains the project ID, capture time and all 18 checks regardless of the current filter. Restrict distribution to the project team.

Address **阻塞** first. Replace reserved example domains and confirm that an independent reviewer can approve without participating in delivery. If CI requires an exact runner tree, keep an approved editing runner online. Check uncertain releases and fresh failed or unknown probes with operations before retrying. **待验证** means a setting or recent observation requires attention. **未启用** marks unused options. **已核对** confirms only the stated local fact.

The **示例地址** count includes configured targets from this project and two shared instance settings, the workspace origin and the optional issuer for enterprise login. If it is blocked, check the [enterprise draft service](intake-drafts.md) and other [connections](connections.md), then the workspace address and the `oidc.issuer` setting in the private `project.json` on the deployment host. Each configured target counts once, including services sharing a host. The report omits the actual addresses. Refresh after applying the reviewed changes. Check login and delivery separately.

Channel, draft, completed run and build evidence covers the previous seven days. Build checks sample up to 12 recent builds and compare them to the current policy. Older evidence can refer to a previous connection or account. Re-test after a configuration change. Scheduled [monitoring](operations.md) and manual checks are distinct. Fresh required manual probes expire after 10 minutes. Refresh before downloading and retain real business acceptance and recovery records alongside the report. See [check design](../design/delivery/readiness.md).

## Switch existing accounts to enterprise login

In Members and permissions, download the identity plan for the project. Register the exact HTTPS callback with the enterprise OpenID Connect (OIDC) provider. Match every selected instance account to the exact stable subject (`sub`) for this issuer and client. Email, a display name or a project invitation is insufficient. Keep a tested local administrator and private host access during rollout. Changing a shared account affects all its projects.

For first setup, prepare two separate owner-only files (0600) on the deployment host. Use one `account=sub` line per account in `subjects` and one line containing the client secret in `client`. Keep both outside the repository. Only check a reviewed issuer URL. Discovery checks compatibility without logging in. Exit 2 means an advertised capability is incompatible. Review every affected role, invitation policy and `localAdminRemains`, back up the instance and stop the service. Re-run plan, review again and substitute the full `approval` value.

```sh
npm run identity -- check --from TEAM.identity.json
npm run identity -- plan --dir /srv/team --from TEAM.identity.json --subjects /private/subjects --client-secret /private/client
npm run identity -- apply --dir /srv/team --from TEAM.identity.json --subjects /private/subjects --client-secret /private/client --confirm REVIEWED_DIGEST
npm run identity -- check --dir /srv/team
```

For more bindings supply only `--subjects`. For rotation supply only `--client-secret`. To return selected users to new independent keys, omit both flags. Direct reassignment is blocked. Removing the last binding removes the provider. These changes preserve explicit project roles and existing invitation policy. Protect `identity-history/`, check the installed revision, restart and verify sign-in, project access and revocation in a second browser. Deliver replacement keys privately and retire unused files according to your policy.

The [isolated exercise](../design/delivery/identity-setup.md) passed on Debian 13 ARM64, Node 22.22, Chromium 156 and Dex 2.46.1. On a disposable Linux host as a non-root user with Docker access, install OpenSSL, Python 3 with bcrypt, and Chromium (`VIBEONE_CHROMIUM` overrides the path). Run `npm ci`, `npm run build`, pull the pinned image below and run the exercise. It uses host networking with only loopback listeners, a throwaway password, a signed subject, a real browser, and checks revocation after restart. No customer identity provider is tested.

```sh
docker pull ghcr.io/dexidp/dex@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab
npm run verify:identity
```
