# Keep questions with the requirement

The intake bot already finds missing information, but the questions disappear with the creation dialog. [Spec Kit clarification](https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md) records answers before planning. [GitLab discussions](https://docs.gitlab.com/user/discussions/) keep resolved threads readable. Preserve business decisions alongside scope and acceptance criteria.

## State and contracts

Collect up to 15 questions per requirement during definition. The bot and SDK analyst suggest drafts. A member explicitly chooses the questions to retain, can rewrite them and assumes authorship on save. `requirement.create` and `requirement.update` accept an optional top-level `questions` array. Update only appends new questions. Reject blanks, duplicates, overlong text and stale versions. Editing a brief cannot remove a saved question.

Product, development, review and operations staff can add an issue with `requirement.ask`. Product staff record a decision with `requirement.answer` using `answered`, `excluded` or `reopened`. Each entry contains the responsible member, server time and an answer or reason. Reopening requires a new reason and leaves prior conclusions readable. Confirmation requires every retained question to have an answer or an explicit scope exclusion. An active execution holds all edits. The policies also apply to administrators and API clients.

Only the latest effective decisions and open questions enter subsequent SDK context as untrusted material. Never include earlier answers after a question reopens. The final archive may include an optional array of IDs, actor IDs, times, outcomes and hashes. Keep the original words inside the project and preserve the checksums of existing archives.

## Prototype and checks

The `#clarification` study places an editable list in the brief form and a compact group below acceptance criteria. Show the next open question in the primary action, status, latest reason and a history dialog. After confirmation the list becomes read-only. Existing requirements with no questions can proceed immediately. Keep a keyboard path, pending submission, required reasons, error recovery, cancel, 320 px and both themes. Exercise the service and the browser with manual and assistant suggestions, reopened issues, cross-project and role denial and frozen evidence.
