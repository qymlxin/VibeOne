# Who can sign and close work

## Review independence

[GitLab approval settings](https://docs.gitlab.com/user/project/merge_requests/approvals/settings/) distinguish submitters and contributors. [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) support independent review of recent changes. VibeOne can authenticate only its own actors. Repository protections and commit checks remain the customer's responsibility.

When `separateReviews` is enabled, exclude the submitter and the current design author at design review. For code review and acceptance, exclude the submitter and everyone recorded as completing a current task. This includes administrators. A reviewer who contributed can still return a submission. Reopening a task invalidates its completion evidence. Evaluate these rules on the current aggregate inside the command transaction, and filter review counts and queues before pagination. Keep production applicant separation independent of the project setting. Reserve machine actor IDs to avoid confusing audit history.

[Reviewer eligibility](review-availability.md) lists current signers before and after submission. `#accountability` follows the existing review dialog. Directly under the submission summary, identify why approval is unavailable and name up to three eligible reviewers, or explain how to add an independent reviewer. Keep return selected, disable approval, and keep the reason field reachable by keyboard. Long names wrap. Test a delegated submission, a task finisher, an eligible reviewer and no available reviewers in both themes at 320–1280 px.

## Incident ownership and recovery

[Alertmanager webhook v4](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config) can send recovery notifications. Use the same fingerprint and start time to match recovery. Require upstream recovery for new and existing unresolved Alertmanager occurrences. Acknowledging an event, a green probe or a manual note cannot substitute for recovery. A late duplicate firing cannot reopen a recovered occurrence. Store the operator and time on acknowledgement, and the resolving actor with the result. Existing records without this metadata should show only known facts. Manual incidents support operator resolution. Follow-up intake remains available throughout.

`#recovery` uses the current incident detail. After status and source show a compact list for ownership and resolution, then the remaining actions. Replace manual resolution for active upstream alerts with the reason and the instruction to enable `send_resolved`. Verify open, acknowledged, recovered, manual and legacy cases, long content, keyboard, small widths and dark mode. Keep loading, missing and retry states on the incident list.
