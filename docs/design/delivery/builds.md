# Trusted builds between tasks and releases

[CDEvents 0.5.0](https://github.com/cdevents/spec/blob/v0.5.0/schemas/buildfinished.json) defines the completed build and package identifier. Its [CloudEvents binding](https://github.com/cdevents/spec/blob/v0.5.0/cloudevents-binding.md) carries the same event metadata. [GitHub Checks](https://docs.github.com/en/rest/checks/runs) associates results with a specific commit. Support a narrow, documented CDEvents profile with project-specific checks in customData. No CI administration or repository credentials are needed in the service.

## Decision boundary

A project may require build evidence. Pin a source, a package name, required check names and a separate machine credential. A trusted CI job posts the final summary for one requirement revision after tasks finish. Require a full commit hash, immutable OCI Package URL with SHA-256 digest and check outcomes. Match CloudEvents attributes to the payload. Deduplicate by source and event ID. Reject conflicting repeats, active runs, unrelated projects and stale revisions.

The latest accepted report for that revision must pass before code submission. Freeze the chosen build with the review. Later reports cannot alter it. Only its exact artifact may be planned for release. Projects without the policy retain the recorded-evidence path. A reviewer may explicitly return a pre-deployment release for rework with a reason. Rollback and rework invalidate current evidence. Preserve history.

## Interface gate

Use one compact evidence panel in the task tab, review tab and release preview. Show the requirement revision to send, the build link, full digest, short commit, passed or missing checks, and the blocked reason. Use text with icons, wrap identifiers on phones, and show a read-only artifact when planning. Prototype #build must cover missing, failed and passed reports, the frozen target, returning to work and both themes.
