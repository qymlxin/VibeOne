# Verify a merged change before code submission

[Orca](https://github.com/stablyai/orca) and [Dimo](https://github.com/DimoADE/Dimo) put code changes close to agent work. Keep review in the customer's repository. Use the documented [GitHub pull request](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request) and [GitLab merge request](https://docs.gitlab.com/api/merge_requests/#retrieve-a-merge-request) APIs. Keep the existing isolated patch export, protected branch checks and independent VibeOne reviews. Never put a forge token in the coding worker.

## Configuration and proof

In the continuous integration (CI) card, enable a merge check to reveal provider, exact HTTPS project URL, numeric project ID and target branch. Keep the read token on the service host, separate from CI, issue and comment credentials. The CI event can carry only the change number in customData.change. Derive the request URL from configured data and reject redirects. Read once, with a deadline and response bound.

Require a merged same-project change with the exact project, canonical link, target branch and `[PROJECT-123]` at the start of its title. The final merge commit returned by the provider must match the CI commit exactly. GitLab can use an explicit squash commit only if there is no merge commit. Never infer a merge from a head commit, branch name or closed status. The repository enforces its own independent reviews. This check proves provenance, not the number or identity of approvals.

Record the event before outbound reads, defaulting to incomplete. Each lookup finalizes only its own row. Newer events keep precedence even if responses arrive out of order. Fail closed on absence, policy drift, mismatch or interrupted lookup. Re-report with a fresh event ID. Freeze only compact public evidence with the reviewed artifact, exclude title, account metadata and API bodies. Keep historical records when retiring the check.

## UI verification

Place a compact merge row under the build checks. Display the provider, expected destination, status and next action. Only show a link and short merge commit for verified results. Show pending, missing, lookup failure, mismatch and frozen states. Warn on policy change. Check keyboard, light and dark themes at desktop and narrow widths. Exercise missing and late evidence, replays, switching targets, CI and release gates using test doubles.

On narrow displays let a short branch wrap as one unit. Long branch paths can wrap within the evidence panel to preserve the full value and focus outline.
