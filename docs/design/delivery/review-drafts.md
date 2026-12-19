# Hand a verified patch to the company review system

Keep [runner export](code-review.md) and [merge verification](merge.md) separate. Follow the review-first workflow of [GitHub CLI](https://github.com/cli/cli) and [reviewdog](https://github.com/reviewdog/reviewdog). Use only official [GitHub pull requests](https://docs.github.com/en/rest/pulls/pulls), [GitHub branches](https://docs.github.com/en/rest/branches/branches), [GitLab merge requests](https://docs.gitlab.com/api/merge_requests/), [GitLab branches](https://docs.gitlab.com/api/branches/) and [GitLab draft titles](https://docs.gitlab.com/user/project/merge_requests/drafts/). The two official coding SDKs never receive a publisher token. No change to AI execution, no push, comment, assigned reviewer, merge, CI approval or release.

## Evidence and boundaries

1. For projects with merge verification, download a versioned review ticket directly from the run. Include public target identity, requirement, base commit, tree and file count. Exclude descriptions, prompts, diffs, personal data and secret references. The ticket is a comparison input. Confirm the target, commit IDs and patch independently.

2. On a trusted review host, use `check` to compare the ticket and runner manifest. Check file types, sizes and digest. Use [git apply --cached](https://git-scm.com/docs/git-apply) to reproduce the tree and change count in private scratch space. Check one local commit directly above the exact base. Leave all refs, object stores, working files and the index in the team clone unchanged. Operators create and publish that branch with their approved tooling and signing policy.

3. `plan` also pins a separately configured HTTPS project URL and numeric ID, checks both remote tips and searches for existing requests by source branch. Use an independent restricted token file. Display the exact outbound fields and approval digest. `open` rechecks the plan before an exclusive local journal entry and one draft request. Use a fixed neutral title with the requirement ID. GitLab prefixes it with `Draft: `, which the author removes when ready. Reject unexpected responses and redirects.

4. Branch APIs cannot atomically pin tips during creation. Verify the resulting request and re-read tips. On timeout, drift or interruption retain the attempt. `inspect` reconciles with the provider without posting. Use one ledger per publishing team. Other hosts cannot coordinate without the same durable storage. A closed, merged or independently created request must be reconciled manually. Do not retry an uncertain write. Protected branch review and the existing read-only CI merge check remain authoritative.

## Interface and acceptance

Add a second disclosure below export in the existing checkpoint panel. Show the forge, branch, project, source branch suggestion, download button and neutral action status. Keep long IDs selectable and wrap on phones. Reuse disclosure focus and light/dark colors. Hide for empty or invalid checkpoints and projects without a merge target. Test download and retry locally, keyboard and 320 px. Validate private scratch behavior with real Git and model provider APIs using local fixtures. Do not create a real request during development.
