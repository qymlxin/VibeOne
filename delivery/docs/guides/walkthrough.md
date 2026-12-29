# Trial walkthrough · From two messages to a delivered weekly report

[简体中文](walkthrough.zh-CN.md) · [Run a full workflow](workflow.md) · [Scope and outstanding items](release-0.3.md)

In the 2 minute 20 second local recording, an operator asks for a weekly sales report by channel. Finance asks to receive it on Monday mornings. Follow the same requirement through a time-zone clarification, a missing column, an incident and a linked follow-up. The digital record still opens after refreshing the page.

The standard demonstration uses synthetic channel messages. An administrator demonstrates the human actions in a disposable instance. No live channel, model invocation, client approval, production release or external account was used. The local HTTP check only confirms the demonstration endpoint. The recording retains the four-bar logo. The text below is an alternative to the silent recording.

## Chapters

| Time | Stage | Action |
| --- | --- | --- |
| 00:00 | Intake | Operations requests a weekly report in Feishu. Finance adds a delivery time in DingTalk. |
| 00:05 | Combine sources | Create one requirement. Specify when the report should arrive and which amounts to show. |
| 00:14 | Role handoff | Inspect the design workflow. No runner is connected, so neither Codex nor Claude Code runs. |
| 00:21 | Design | Save a first proposal with the aggregation method, validation procedure and failure handling. |
| 00:27 | Break down work | Backend development comes first. Validation remains blocked until the query is complete. |
| 00:37 | Design review | The reviewer finds an ambiguous time zone. Return the proposal and use Beijing time for the reporting week. |
| 00:46 | Compare revisions | Check both versions against the review comment before approving the revised reporting period. |
| 00:56 | Development and QA | Use sample change and test references. Completing the prerequisite makes validation available. |
| 01:04 | Code review | Submit the change reference. The reviewer checks the scope and test evidence. |
| 01:11 | Acceptance | The report arrives on time, but the refund column is missing. One failed criterion blocks acceptance. |
| 01:19 | Retest | Check the finance account against the test ledger. Both criteria must pass before approval. |
| 01:27 | Release approval | Submit the candidate, fallback version and validation plan in the local trial environment. |
| 01:35 | Deployment receipt | Record the simulated deployment receipt. Delivery remains blocked until the application is checked. |
| 01:43 | Incident | The report slows down during observation. Recording an incident blocks delivery again. |
| 01:51 | Recovery | Recheck the service after resolving the incident and send the peak-load problem back to the inbox. |
| 01:58 | Archive | Reopen the delivered record. Check sources, revisions, recovery history and the downloaded file digest. |
| 02:06 | Follow-up | Turn the remaining performance problem into a new requirement linked to the original through the incident. |

## Repeat the trial

Run `npm run demo` in a prepared checkout. Use a new private `VIBEONE_DATA_DIR` and an unused local `VIBEONE_PORT` for a separate trial. Open the inbox for project `VO`, select the two messages from 唐昕 and 沈玥 and choose `合并建单`. Keep the names and identifiers synthetic. The recorded run created `VO-129` and `VO-130`. Their numbers are assigned by each database. To avoid changing sample data, open the [existing proposal](http://127.0.0.1:4317/#/VO/work/VO-127/design), [incident](http://127.0.0.1:4317/#/VO/work/VO-128/delivery) or [delivery record](http://127.0.0.1:4317/#/VO/work/VO-120/delivery) instead.

The recorded run checked the two sources, blocked QA task, disabled acceptance and delivery actions, both proposal versions, the latest healthy observation and one recovery. It compared the downloaded JSON digest with the on-screen SHA-256 and navigated both ways between the original and follow-up. The underlying browser regression is in [delivery.spec.ts](../../e2e/delivery.spec.ts).

The MP4 and two optional WebVTT tracks are separate local deliverables. The Chinese caption strip sits outside the application viewport. For a real pilot, verify the release independently and collect evidence with the assigned reviewers using [the site checklist](offline-acceptance.md).

```text
VibeOne-0.3.1-walkthrough.zh-CN.mp4
1600 × 900 · H.264 · 25 fps · 17 chapters
SHA-256 96bf55827a322b95bf9a13f21ad440b03aae0a28b5009a2146097752ce2f6695
VibeOne-0.3.1-walkthrough.zh-CN.vtt
VibeOne-0.3.1-walkthrough.en.vtt
```
