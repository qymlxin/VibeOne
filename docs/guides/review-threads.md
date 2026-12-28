# Track review findings

[简体中文](review-threads.zh-CN.md) · [Deliver work](workflow.md) · [Design](../design/delivery/review-threads.md)

Open **方案与评审** on a requirement in design or code review. Try [VO-127](http://127.0.0.1:4317/#/VO/work/VO-127/design) for a design and [VO-126](http://127.0.0.1:4317/#/VO/work/VO-126/design) for a change in a fresh demo. These are local examples. Do not enter customer information.

1. Choose **提出问题** for a change that must be verified before approval. Select the exact page, criterion, task or part of the submitted work. For example, ask whether retrying an interrupted export can generate two files. Use the activity tab for ordinary comments.

2. Reply during review. Returning a submission keeps the original finding. For code rework choose tasks to reopen. Review the finding while editing and resubmit. Select **查看 v1** on a carried finding to see its original design. Use the version menu to return to the latest work.

3. Use **核对并解决** and record what was actually verified. If new evidence contradicts the resolution, expand **已解决** and reopen with a reason. Approval requires zero open findings in this review stage. Record the decision separately.

Product, development, operations and review members may reply. Only reviewers or administrators who can sign off can open, resolve or reopen. With independent reviews enabled, submitters, the current design author during design review and task finishers during code review cannot sign. Each review type supports 24 findings, each with 16 follow-ups of 600 characters. The last slot is reserved for resolution. Keep sensitive information outside discussions.

## Ask for a read-only assessment

**用 AI 分析** fills the optional instruction with one selected question and its reference. Check and edit the text before choosing to submit. The usual project context still applies. Other questions and replies are not automatically included. Opening or cancelling the dialog does not submit work. On confirmation the existing Codex or Claude Code SDK worker may incur charges. The model cannot resolve or approve findings.

## API example

Send each command separately with the current requirement version and a unique `Idempotency-Key`. Retry an uncertain request with the same key and unchanged body. Positions in `screen:0` and `criterion:0` are zero-based. Use the submitted task ID for `task:T-1`.

```json
{"type":"review.open","id":"SHOP-1","version":12,"anchor":"task:T-1","note":"Check export retries after a network interruption."}
```

```json
{"type":"review.respond","id":"SHOP-1","version":13,"finding":"R-1","action":"resolve","note":"Retried one export twice and verified a single result."}
```

The delivery record preserves revisions, actions, member IDs and digests of the location and text. Consult the originating instance to read the discussion. A reply by itself cannot satisfy an approval.
