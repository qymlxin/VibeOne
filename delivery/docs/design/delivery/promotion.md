# Verify an artifact across environments

[Kargo’s multi-stage example](https://github.com/akuity/kargo-advanced) qualifies artifacts for downstream environments. [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) apply approvals per target, while [Argo Rollouts](https://argo-rollouts.readthedocs.io/en/stable/features/analysis/) evaluates observations. VibeOne takes the same build through an ordered path with explicit decisions at every step.

## Project policy

Optional `promotionPath` lists two to six unique configured environment IDs. It requires `quality` and a reviewed build with a [digest](https://docs.docker.com/dhi/explore/security-concepts/digests/). Only the last environment may be production. Omitting this setting retains the single-environment workflow. Each plan records the path, step, predecessor and a fingerprint of the routing and check definitions. Recheck before approval, dispatch, pipeline delivery and verification. A configuration change blocks forward action. Restore and verify the original configuration, or use the existing controlled rework or rollback when applicable.

## Verification and rework

After a successful receipt, the operator submits `release.promote` with the expected next target and a conclusion. The same checks as final delivery apply, including unresolved incidents and fresh measurements bound to this attempt. Save the measurements, operator and time, release this environment and return to planning. This action never dispatches a job. The next environment gets a new plan, fallback, decision, attempt and fresh observations. Only the final `release.close` creates the archive. It includes the plans, build, checks and verification history.

A rejected or failed deployment stays at its own step for any new plan on that build. Rework or successful rollback requires a new review and build and starts at the first environment. Rollback acts on the current deployment only. Previously verified environments are historical records and have their own operational lifecycle.

## Interface and validation

On the delivery tab, place an ordered list below the toolbar showing the current, pending and verified steps. Names wrap, the active step uses `aria-current`, and icons have text equivalents. Lock the environment and build in the plan. Before the final target, replace close with 通过本环境 and state that the next step requires separate approval. Use the shared loading, retry, empty and modal states. Test `#promotion` in both themes, with long names, 320–1260 px, keyboard return, missing evidence, policy change and final completion. Test direct attempts to skip, stale results, rejection, restart, receipt isolation and changed routing in the service.
