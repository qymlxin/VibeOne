# Delivery evidence at closure

[GitLab release evidence](https://docs.gitlab.com/user/project/releases/release_evidence/) collects related records in a downloadable JSON snapshot. We need a similar handoff across intake, design, SDK roles, tests, operations and release. Freeze a small index in the same SQLite transaction as `release.close`. Building the index from live dashboards at download time would make new incidents change the historical picture.

## Boundaries

Capture the project, requirement number, version, owner ID, closure audit sequence, operator ID and time. Include all linked intake identities, design and prototype milestones, planned and actual task ownership, run IDs, roles, engines and code checkpoints, human decisions, test attempts, CI identity, deployment attempts and receipts, the final health observations and relevant recovery references. Keep the relevant release history including rejected and rolled-back attempts. Use database queries scoped to this project and requirement, independent of page limits. Include environment incidents recovered since the final successful deployment. Dates are service timestamps.

No raw messages, comments, URLs, API credentials, free-form narratives, code, logs, names, prompts or model results. Preserve SHA-256 references to the exact UTF-8 evidence text and artifacts for internal cross-checks. The supported CI artifact identifier is also safe to display when it is a validated OCI package reference. Treat IDs, hashes and times as internal data. A checksum detects changed bytes when compared to a trusted copy. It does not authenticate the operator or prove that an external test ran.

Project members can retrieve `/api/projects/{project}/requirements/{id}/evidence`. Return `format`, an immutable JSON snapshot and its checksum, excluding the envelope from the checksum. A missing snapshot stays missing. Existing deployments keep their history without fabricated evidence. The signed release close event lets subscriber systems initiate their own authorized lookup.

## Interface and validation

`#evidence` places the archive in the release tab after closure. Show the recorded requirement version and time, a fact list, the digest and a privacy notice before the download button in a modal. Disable downloads on validation failure. Use the existing loading, retry, keyboard and theme controls. Test 320px, long identifiers, failure, missing archive, keyboard focus return and exact downloaded bytes. Test older records, database reopen, later incidents and simultaneous attempts.
