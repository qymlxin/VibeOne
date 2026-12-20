# Resolve findings before approval

[简体中文](review-threads.zh-CN.md) · [Independent decisions](accountability.md) · [Wireframes](wireframes.md)

[GitLab discussions](https://docs.gitlab.com/user/discussions/) preserve replies and resolutions. [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) can require conversation resolution. [Penpot](https://github.com/penpot/penpot) places feedback next to the work. In VibeOne a reviewer needs to identify the exact submitted design or code revision and ask for a verifiable change. Keep ordinary comments and pre-confirmation business questions independent.

## Scope and guarantees

During design or code review, eligible reviewers open specific findings against the submitted work. The service derives a short label from an offered section, page, criterion, task or change record and stores it with the original design number and submission revision. Changing page order, names, or subsequent submissions cannot move that reference. Each finding remains associated with the same requirement and review stage.

Product, development, reviewer and operations roles may reply during that review stage. Only eligible reviewers may resolve or reopen with reasons recorded against the current submission. Apply the same independent-review restrictions used for approval, including administrators. Refuse obsolete versions, concurrent agent work and updates outside the active review. Up to 24 findings per review stage, 16 follow-up entries each and 600 characters per entry. Reserve space to resolve an open finding. The service assigns identifiers and authors.

Unresolved findings prevent approval. Reviewers can always return work under existing rework rules. Show open findings read-only during rework, then allow replies and resolution on resubmission without changing the old design, CI binding or approval history. Pin every transition to the current requirement version. The final approval stays a separate operation. Keep findings out of automatic SDK prompts, plugin events, external feedback and notification text. Evidence may include identifiers, revisions, actions and content digests.

## Interaction to validate before integration

Prototype `#review-threads` sits in the existing design column under the submission context. Place unresolved items first, with numbered anchors, author and time, a short status, expandable history and distinct text actions. Collapse resolved items. Include old open findings on the latest version and retain the original reference. Historical design selections are read-only. Use the established neutral surface, purple actions, amber open state, green resolved state, text and icons. Narrow screens wrap content and actions. Keep dialogs keyboard accessible and restore focus.

Explain why approval is blocked in the review dialog. Replies and resolution require text. Preserve edits during an error. Show work in progress, no findings, closed history, view-only access and reviewer conflict. A separate action may prefill the existing editable AI request for one open finding. Preview only the selected text and original reference. No replies, implicit runs or automatic choice of provider. Keep all regular SDK policies, billing checks and manual approval.

Check light and dark layouts at 320–1440 px, long text, Escape and keyboard submission, return and resubmission, conflict, reopen and error recovery. Repeat against an authenticated service, including stale writes, idempotency, no cross-project access and no text disclosure.

## Focus after closing a decision

The integrated reviewer scenario exposed a competing focus restoration. Both desktop and narrow tests ended on the opener. Validate the actual modal path in the study. Escape returns to the opener. Explicit navigation or a successful save returns to the latest findings heading, even if an older version was selected. Use the modal close lifecycle and the destination render, independent of animation timing.

## Route unresolved work to the people who can act

Follow [GitLab to-do grouping](https://docs.gitlab.com/user/todos/) and the [notification reasons used by GitHub](https://docs.github.com/en/rest/activity/notifications). The existing personal inbox gains a reason called **评审问题**. Show one current row per requirement to the owner and current submitter with a working role. Deduplicate the same person. Use the usual row layout and icon size, stage and unresolved count. Opening the row marks it read and selects **方案与评审**. Do not include a finding body in the notification.

Opening or reopening a finding creates a new unread notice. A smaller set retains its read receipt. Rework keeps the notice. Handover or resubmission moves it to current participants. Resolution or withdrawal removes it. When an owner or submitter replies during review, refresh the existing eligible reviewer notification. Keep independent approval exclusions and per-project read boundaries.

Use a standalone copy of **我的通知** with sample cases before connecting it. Validate source filtering, keyboard activation, empty, error, read and navigation states in light and dark themes at desktop and phone widths. Repeat with real commands, role changes and receipt checks.
