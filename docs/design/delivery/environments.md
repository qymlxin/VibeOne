# One release per deployment target

[GitLab resource groups](https://docs.gitlab.com/ci/resource_groups/) serialize deployment jobs. [GitHub Actions concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) scopes competing work. [Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/) evaluates measurements during a rollout. Use a stable project and environment ID for each independently deployed target. Copying the same physical target across IDs bypasses coordination. Use one project per release authority and keep the pipeline’s own lock for operations outside VibeOne.

## Transactional ownership

Several plans may wait for review. Approving a forward plan checks for another owner and reserves the environment until closure, successful rollback, explicit rework before dispatch or replacement of a confirmed failed plan. An uncertain response or failed rollback keeps the reservation. Derive ownership from the current plan in the persistent ledger. Repeat the check at dispatch, before external I/O and at closure. Never silently discard approvals, release on timeout or cancel the other workflow. Show a link to the holding requirement. Rollbacks follow the same plan.

## Observation evidence

Attach observations to the successful deployment attempt at probe start. A pre-deployment result, a probe for another attempt, a changed check definition, an unhealthy or missing sample, an observation over ten minutes old or a related unresolved incident blocks closure. After an incident resolves, collect fresh evidence. At closure copy the exact passing observations into the release. Later measurements and resource removal cannot change historical evidence. Earlier records without snapshots remain labeled as such.

## UI contract

Use the established notice and named action to navigate to a competing release. Returning a blocked proposal remains available. Replace live controls with a timestamped, read-only record on closed plans. Check blocked approval, failed or stale measurements, recovery, snapshots, keyboard focus, dark and light screens and 320px width in #environment. Give the demo a free trial environment separate from the occupied sample target.
