# Project integration plans

Use the catalog approach of [Backstage templates](https://backstage.io/docs/features/software-templates/writing-templates/), the operator-controlled files in [Grafana provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/) and explicit change review in [Argo CD](https://argo-cd.readthedocs.io/en/stable/user-guide/diff-strategies/). [Portainer](https://github.com/portainer/portainer) informed the separation of a named environment from its runtime. Preserve the existing compact workbench, keyboard navigation, four-bar mark and Chinese labels.

## Workflow

In Integrations, project administrators open a full page with an installed summary, searchable catalog, pending change count and review action. Group the forms into business intake, development and approvals, deployment, infrastructure and subscriptions. Each row states the purpose, status and next action. A form edits one connection at a time. Use the existing dialog with a scrolling body and fixed actions. Dependent fields appear only for the selected type. Resource IDs link environment checks. A guided runtime option prepares a host profile and registers its read and write endpoints with a separate business probe.

Keep draft changes in page memory and support explicit file import/export. The review sheet lists additions, replacements and removals, affected targets, operator-supplied or generated credentials, dependencies, and copyable verification commands. No password or token field. Show loading, empty search, validation errors, blocked changes, retry and keyboard return focus. Test catalog search, form edits, duplicate IDs, import failure, file round-trip, disabled actions, narrow layout and both themes before wiring the page.

## Data boundary

The versioned `io.vibeone.connections.v1` file describes explicit changes to one project. Omitted entries are preserved. A current-project change binds to a revision. An additive installation plan can only add missing entries. Member, identity, database path and credential reference changes are outside this format. Access to installed state and dry-run validation requires a project administrator. Return a minimal inventory and safe references. Keep incoming drafts out of audit text. The web service performs no external connection or file mutation in validation.

Form validation and operator planning share typed schemas. Integration roles cover Feishu, DingTalk, CloudEvents, GitHub, GitLab, Jira Cloud, one draft bot, official coding SDK policy, CI, alerts, metrics, health resources, Kubernetes image binding, eight host engines, environments, promotion and signed subscriptions. Require trusted URL forms, exact CI package mapping, explicit health checks and matching project scope. A restricted plan cannot introduce an arbitrary process, credential name, plugin script or coding provider.

## Host activation

An operator reviews the changes against the actual instance directory. Derive credential references on the host. A new trust destination receives a fresh reference. Keep provider secrets in private files. Generate inbound credentials locally, reject missing or reused keys, and never print values. Confirm the exact plan digest after reviewing all destinations. Recheck the current revision, validate the whole instance and avoid changing a target with an active attempt. Make writes exclusive, atomic and recoverable. A private history retains prior settings and fingerprints, with explicit reviewed rollback. Never roll back a different project’s subsequent changes. Do not erase credentials during rollback. Restart and verify the service including any container file bind mounts.

## Preparing a different installation

Above search, show the active scope as a compact line with a folder icon and a link to prepare a new project. Ask for the target project code in one dialog, normalize to upper case, focus errors, and explain the limit on additions. Keep drafts separate in the current signed-in workspace until a project switch or page refresh. A return link restores the live scope. Test both palettes at 320 and 1440 pixels.

A portable preview validates against an empty configuration. It never looks up another project's existence, secrets or resources. The target host must repeat validation against its actual state. Only the host determines the final credential references. Separate the installation template with people and review policy from its additive connection plan.

## Changes while work is in progress

A release holds every environment in its approved promotion path, including later resources. A rejected release can still carry a frozen build through that path. Before activating or reverting, check current runs, live releases, every path member and queued subscriptions under the service lock. Show the previous and proposed destinations and policy summaries to the operator, including checks, scope and production flags. Omit message allowlists, query values, people and secret values. Fail closed on unknown history and require review after any revision change.
