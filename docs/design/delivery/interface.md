# UI contract · Requirement workspace

## Reading order

Use a neutral, opaque shell with a VibeOne mark and blue selection. Prefer quiet dividers to floating panels. Brand and Latin text use Manrope, technical ids use JetBrains Mono, Chinese uses PingFang SC or Microsoft YaHei. Retain distinct focus, success, blocked and destructive tones in light and dark. Stage icons must work without color.

- Left navigation about 190 px. Brand, project selector, work, delivery, governance, identity and theme. Inbox and pending reviews reflect real counts. A collapsed rail preserves labeled tooltips.

- Next column about 310 px. Queue title, create, contextual search, filters and independent scrolling. Each row places id and update time above a readable title, then priority, stage and assignee. Preserve stable selection and scroll.

- The main pane places a copyable key, favorite and AI action above the title and primary next step. A horizontal rail shows definition, design, review, development, code review, acceptance, release and observation. Open the corresponding section on selection. Overview pairs the brief, criteria and tasks with people, source messages and recent evidence. Tabs keep the same requirement visible while inspecting design versions, review decisions, dependencies, SDK runs, deployment and activity.

## Other views and actions

- Inbox shows source, time, sender and original body with multi-select. A sticky action opens a draft with editable summary, acceptance, priority and owner. Sending selected texts to a configured bot is explicit. Existing links and dismissal reasons remain discoverable.

- Reviews, runs and releases are queues of the same requirements with a deep link to the relevant tab. Review decisions require an explanation. The run dialog previews context, role, task, engine availability and write scope. Mark queued, active, cancelling, interrupted and failed attempts distinctly. Show partial evidence without conflating it with completion.

- Release forms juxtapose environment, artifact, fallback, checks and reviewer. Dispatch and rollback confirmations restate the target. Resource rows show type, owner, environment, last result, time and a read-only check. Incidents show severity, impacted item, evidence, resolution and return to inbox. Integrations report configuration and health without secrets. The audit view filters actor, action and source.

## Interaction states and acceptance

At tablet widths collapse navigation, then move secondary facts beneath the main content. On phones use a single pane with explicit back, a navigation drawer, touch-sized actions and local tab overflow. Inputs have persistent labels. Dialogs trap focus, close on Escape and return focus. Show an initial progress state, empty explanation and next action, retryable errors and revision conflict messages. Prevent duplicate submission and keep input on failed saves. Respect reduced motion.

Validate the prototype before promoting the shell. Check desktop at 1440 and 1280, tablet and phone, both themes, keyboard search, filtered empty state, decisions, tabs and multi-source creation. Test the shipped UI again against the real API.

## Private instance entry

Before any project data is available, show a centered compact access form on an opaque surface. One password field takes the personal VibeOne access key. Keep provider secrets out of the UI. Show invalid-key feedback inline and restore focus. The demo can open its local session automatically. Identity opens a membership summary and sign-out. A browser refresh or project switch cannot transfer authorization.
