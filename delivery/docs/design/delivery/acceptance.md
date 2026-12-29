# Evidence for every acceptance criterion

[Kiwi TCMS](https://kiwitcms.readthedocs.io/en/latest/guide/testrun.html) lets testers follow individual cases and record outcomes. [GitLab test reports](https://docs.gitlab.com/ci/testing/unit_test_reports/) expose results at case level. VibeOne needs the link from a business promise and a specific submission to its human test evidence. A successful build alone cannot answer whether the requested behavior was observed.

## Workflow

During acceptance, require `review.check` from an authorized reviewer for each locked criterion. Use zero-based indices in the protocol and one-based numbers in the UI. Save the observation, result (`passed`, `failed`, `blocked`), actor, time and submitted revision. Retests append records. Only the latest result per criterion counts. A newer failure voids the previous pass. In projects with separate reviews, the submitter and task finishers cannot record results. Keep the version check, idempotency and active-run lock.

Every new acceptance approval requires all criteria to pass. A return may happen early and must reopen tasks. Preserve the entire round alongside its decision, change evidence and build, then clear live results. A new submission always starts empty. Past decisions and deployed versions stay intact. New clients and runners must be rolled out with the server.

## Test suggestions

The QA role may return up to 30 proposed cases through the two official SDKs. Each has a criterion index, title, steps and expected observation. Reject foreign indices and executable fields. During acceptance show the latest valid proposal for this submission with its corresponding row. Reviewers enter their own observed outcome even when the proposal looks correct. Suggestions, CI and human results remain distinguishable.

## Interaction and checks

`#acceptance` in the delivery study uses the overview column. Show progress, numbered rows, text plus icons and a record or retest action. Expand earlier attempts inline. Use a keyboard-accessible dialog with an initially empty verdict and required evidence, retaining input on failure. The final review always permits a return. Explain blocked approval and provide a path to the overview. The live screen uses the existing loading, stale version and retry states. Check both themes, narrow widths, Esc and focus, blocked → passed → failed, partial coverage and independent sign-off.

The Chrome study passed at 320, 390, 720, 1000 and 1440 pixels. The keyboard path returned focus on Escape, a blank submission stayed open and a third attempt exposed both earlier verdicts. Reviewed the light list and dark dialog before implementation.

## Preserve the exact completion text

[SQLite explains embedded NUL and full-value BLOB reads](https://www.sqlite.org/nulinstr.html). [Node's SQLite type mapping](https://nodejs.org/api/sqlite.html#type-conversion-between-javascript-and-sqlite) exposes BLOBs as bytes. On Node 22.22.0 a synthetic completion containing `A\u0000B` remained in the task JSON, but a plain audit text read stopped at A. The original digest could no longer be verified. A NUL alone also passed the former nonempty input check.

- Validate new human evidence in `task.move`, `review.submit` and `review.check`, plus `review.decide.reason`. Keep the existing trim and 2,400 UTF-16 unit limit. Preserve internal tabs, CR, LF, CRLF and valid Unicode, including joined emoji. Reject other C0 controls, DEL, C1 controls, isolated surrogate code units and content consisting entirely of whitespace, format characters or default-ignorable code points. Reject the whole command before a task, review, audit event or request key is stored. Keep the general note contract, SDKs and release procedures unchanged.
- Read the full UTF-8 audit note bytes for the requirement timeline, project audit list and the single [return](task-rework.md) or [acceptance](criteria-map.md) completion. Verify [valid UTF-8](https://nodejs.org/download/release/v22.22.0/docs/api/buffer.html#bufferisutf8input) and all original reference, prefix and digest checks before serving a proof. Preserve the full decoded value, including any legacy NUL, in the JSON response. The existing plain-text viewer can display the suffix. A corrupt or mismatched proof remains unavailable.
- Do not edit existing evidence, approvals, audit events or [delivery archives](evidence.md). The archive digest still covers the original text. Keep notes out of audit exports and plugin deliveries. Test control-only values, multiline input, old completions across both read paths, altered suffixes and audit and snapshot consistency. Reuse the current field error and history views.
