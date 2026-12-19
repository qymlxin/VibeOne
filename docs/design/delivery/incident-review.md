# Incident response, review and prevention

[简体中文](incident-review.zh-CN.md) · [Monitoring](monitor.md) · [Operations summaries](telemetry.md) · [Requirement follow-up](follow-up.md)

## One incident, two independent outcomes

Consider a download service recovering after an overloaded database slowed large exports. Operators need the sequence of decisions and the next responder, product needs a considered follow-up, and the team still owes verification that pagination bounds the work. Recovery must close the alert promptly. Corrective work can continue afterwards.

Use the incident timeline from [GitLab](https://docs.gitlab.com/operations/incident_management/incidents/), the response and retrospective flow of [Mattermost Playbooks](https://github.com/mattermost/mattermost-plugin-playbooks), and the impact, contributing causes and accountable actions in [Google SRE postmortems](https://sre.google/sre-book/postmortem-culture/) and its [workbook](https://sre.google/workbook/postmortem-culture/). Keep confirmed facts separate from hypotheses and provide an explicit no-action reason.

## State and access

- Keep the existing incident lifecycle and recovery authority. A live monitor or Alertmanager can still settle its own incident during handover. An incident blocks delivery precisely while unresolved. Investigation, notes, AI results, reviews, transfers, and action completion never mark it recovered or mutate the original release.

- All project members can inspect the record. Only operators and administrators write response notes, hand over an acknowledged incident to another active operator, publish a review, assign or verify work, reopen a closed action or record an explicit decision to drop it. Require a reason and preserve the first acknowledgement and every later decision. A working assignee may add evidence to an open action. A disabled member retains historical attribution and can be replaced by an operator.

- Before recovery, add up to 32 time-stamped impact, mitigation, verification or transfer notes. After recovery, publish a structured review including impact, cause status (confirmed or under investigation), analysis and recovery evidence. Include corrective actions with an owner and a UTC due date. Record an explicit reason when no action is needed. An unconfirmed cause requires an open investigation action. Corrections are additive, with a revision reason and retained history. Revisions can add actions and never silently remove an earlier obligation.

- Use up to 8 review versions and 12 actions per incident. Each open action has a bounded trail of progress, reassignment and final decisions with one place reserved for closure. Derive live counts, owners and earliest outstanding due date. The incident list can filter resolved incidents awaiting review, those with pending actions and my active handovers or corrective work before pagination. Keep current incidents and all resolved incidents accessible regardless of review.

- Read the detailed log separately by project and incident ID, with a small summary in existing incident lists. Store it transactionally with the incident revision and receipt. Require the displayed revision, an idempotency key and current permission on writes and retries. Keep note bodies and responder identities out of outbound events. Preserve an operator's input on failure and fail closed on a stale revision. Never replace a follow-up already created.

- Keep the existing single follow-up and incident-to-requirement trace. After review an operator may preview and submit the open corrective action titles and deadlines as the incident follow-up, with no copied alert description, raw analysis, participant names or credentials. This is internal intake only. Product triages it through existing manual or draft-only channels. This operation cannot sign off an action or change a task, approval or deployment.

## Optional AI analysis

For a linked, active requirement at a stage already supporting the SRE role, allow the operator to explicitly request a single read-only analysis with the official Codex or Claude Agent SDK. Reuse the existing engine selector, cost warning, policy, quota, lease, permission checks and cancellation. The preview shows the added allowlist of source kind, severity, status, response counts and recovery timing. No alert title, body, incident notes, responder IDs, hostnames, telemetry payloads or prior review text are added automatically. Normal requirement and repository context still applies. Manual instructions must be editable. Confirm the requirement and incident revisions and relationship before issuing work. Mark stale results for review without embedding them into the signed record. Never prompt or execute on a customer's behalf from incoming alerts.

## Screen study and acceptance

Keep the existing incident row. Add one accessible case button, short open work counts and the current owner beside the first acknowledgement. Add a second compact filter row if needed. One wide dialog contains a header, timing, timeline, current review and outstanding actions. A single editor replaces the body without stacking dialogs. On mobile, stack fields, wrap long text and keep the close and primary actions reachable. Use the existing four-bar mark, type, neutral cards, status colors, focus ring and day and night palettes. Show empty, loading, failed, read-only, pending, retried, outdated and saved states. Avoid resolving a case from the review panel.

Verify a standalone study before wiring it, then test role isolation, races with automated recovery, stripped event bodies, duplicate submissions, immutable prior reviews, no bypasses of release gates, exact intake previews, responsive keyboard access and the SDK lease boundary with synthetic fixtures. No customer or model credentials are needed.

### Review the incident context before using an SDK

The response panel offers a single read-only SRE request for linked incidents. Read current eligibility from the linked requirement. Explain a blocked stage, withdrawal, an active run or missing worker. The editor uses the existing engine, budget and fee controls, states the requirement and incident revisions and shows the exact additional fields in local language with units. Leave task, sequence and separate runtime attachments out of this request. The editable instruction may add customer text, so the warning applies to it too.

Check both versions at enqueue and again at handoff to the worker. Reject client-supplied incident data. A new entry or recovery after the lease started must not block the operator’s response. Keep the shared snapshot in execution details. If it is stale, display a warning and a link to the live event. The run cannot change the incident. No new SDK surface or remote command is introduced.

Only the incident fields are minimized here. The ordinary requirement, design, recent review, release context and repository still go through the usual project policy, so they must be safe for the selected provider.

### Personal incident reminders

The [GitLab To-Do List](https://docs.gitlab.com/user/todos/) connects work to a current assignee and the [GitHub inbox](https://docs.github.com/en/account-and-profile/managing-subscriptions-and-notifications-on-github/viewing-and-triaging-notifications/managing-notifications-from-your-inbox) lets people filter by reason. Use the same private [notification center](notifications.md) for incident response, including events with no linked requirement. No chat, e-mail, paging or automatic AI submission.

Unclaimed events, missing reviews after recovery and new owner evidence awaiting verification go to current operators and administrators. A handoff addresses the current operator. An ordinary progress update does not reset their read receipt. One private row groups each active contributor’s open corrective actions per event with the earliest UTC deadline. Changing or reopening an assignment renews the notice. Narrowing it can keep a read receipt if the deadline is unchanged. Completing an action removes it from pending work. Unavailable owners remain visible to operators for manual reassignment in incident response.

Show assignments immediately, then mark them unread on the due day and once more when overdue. Read receipts use the observed UTC phase and never advance past the last delivered topic. Use a distinct subject key for each incident, backfill at startup, update on every incident write, and read titles only for the requested page. Filter recipients and roles before counting, paging and acknowledging. No copies of logs, people or evidence in the notice body.

Add one incident reason to the existing selector. A compact row shows the incident title, optional requirement key, next action, count and due date. Retain the existing separate read button, error, empty, pending and focus states. Opening the row leads to the exact project event. Verify handoff, resolution, narrowing, overdue phases, anonymous source data, private receipts, keyboard, both themes and narrow screens before rollout.

## A hands-on example

Reuse the verified response detail, history and correction rows. On a fresh database keep VO-121 open and add one recovered export incident to VO-128. Show a previous shift, handoff, reviewed cause and two outstanding items. One belongs to the current user. The other has evidence ready for verification. Link from delivery, notifications and the corrective queue. Use normal commands, no model results. Preserve all existing workspaces.

## Share the existing analysis form

Both routes that open the incident panel already depend on the run form. The production build reports that its separate dynamic import cannot create a separate chunk. Keep the route boundary, render the same form directly and preserve the reviewed fields, loading states for remote data, checks and focus return. Follow [React lazy](https://react.dev/reference/react/lazy) and [Vite code splitting](https://vite.dev/guide/features.html#dynamic-import). Check the existing incident prototype, bundle output and browser submissions without making a model request.
