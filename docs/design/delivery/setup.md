# A repeatable company pilot

[Backstage software templates](https://backstage.io/docs/features/software-templates/writing-templates/) separate parameter collection from execution. Their [dry run](https://backstage.io/docs/features/software-templates/dry-run-testing/) lets a team see the effects before making changes. [GitLab project templates](https://docs.gitlab.com/administration/project_templates/) show how repeatable starting points reduce setup work. Use a portable file to cross the boundary between the person preparing a pilot and the administrator on the installation machine.

## Scope

Start a new single-project installation. Existing data, project settings and credentials never enter the wizard. The file is private business data. It is a configuration draft with no keys, scripts, plugins or outbound actions. Never accept an arbitrary command, filesystem destination or token from the draft. The deployment operator reviews it offline and names a new directory. Existing instances and their secret files remain untouched.

- `io.vibeone.setup.v1` holds the project ID and label, prototype and independent-review policies, and one to 32 member IDs, display names and roles. Start with fictitious accounts for administration, product, development, review and operations. Require an administrator and, for independent review, a second eligible signer. Each member starts with one role. Existing project configuration supports more roles and OIDC.

- Optional switches allocate separate local credentials for an SDK worker, CloudEvents tickets, Alertmanager, metrics and a named GitHub repository. An optional HTTPS health URL creates one non-production manual environment and one HTTP probe. Check for accidental secrets in paths. No automated connection test. Paid APIs, chat providers, other resource types, CI and production remain explicit configuration on the deployment machine.

- Browser state stays in the dialog. The same bounded, strict validation runs on the installation machine. `instance:plan -- --from` previews project, roles, policies, enabled services and credential filenames without writing or loading any existing instance. `instance:init -- --from ... --dir ...` generates distinct random key files on that machine only. Preserve the original one-person CLI flow. Reject mixed modes and invalid or extra properties before writing.

## UI and acceptance

In Integrations, an administrator opens **New instance**. Use the existing wide dialog, compact numbered progress, one primary action, blue active steps and a sticky footer. Four steps cover project policies, members, optional connectors and a final summary with exact commands. Mark it as local. Keep edits on back, explain missing data, focus invalid fields, tab to remove or add a member, restore focus on Escape, and discard the draft on close. Show a pending state for a lazy-loaded view and an explicit recovery path if loading or downloading fails. On 320 px screens stack labels above controls. Use the workspace light and dark tokens.

Validate the `#setup` prototype before integration. Then test the downloaded file through plan, initialization, login and role enforcement. Include duplicate and reserved IDs, absent approvers, a private URL, mixed flags, unknown fields, existing targets, permissions, repeat installation with different credentials and absence of template submissions.
