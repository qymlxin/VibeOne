## Agent skills

### Issue tracker

Track issues in local Markdown. Before creating, reading, or updating issues, read `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. Before triaging issues, read `docs/agents/triage-labels.md`.

### Domain docs

Use a single-context layout. Before exploring domain models or recording architecture decisions, read `docs/agents/domain.md`.

## Git commits

Write every Git commit message in English following Conventional Commits (`<type>(<scope>): <summary>`) across `VibeOne` and companion repositories (`VibeOnePlugin`, `VibeOneDocs`). Use ASCII English only for commit subjects, bodies, and tag messages.

## Documentation & internationalization

Maintain repository READMEs, guides, architecture docs, and functional design docs in both English and Simplified Chinese (paired files or mirrored `en/` and `zh-CN/` trees). When creating or editing a document, update both language versions together so they stay in sync. Preserve code identifiers, protocol names, and links in both versions, and explain domain terms on first use. Keep agent configuration documents (`AGENTS.md`, skills, rules, hooks) in English. Keep new UI copy cleanly structured for internationalization.

## UI delivery

For every UI-affecting feature, including small additions, define the layout, hierarchy, styling, and interaction states before implementation. Use the approved prototype code and established visual language. Deliver the designed interface with the feature, including light/dark mode, loading, empty, error, and keyboard-focus states. Inspect the rendered result and use focused checks; do not add a separate user approval gate or run broad regressions for routine UI changes.

## Personal workspace

Read MEMORY.md and the linked design before changing the personal workspace. Keep the Rust personal Host independent from the optional Go service. See docs/adr/0005-personal-first.md for the product and packaging boundary. Include the paired memory update in each small feature commit. Use only the public Codex and Claude Agent SDKs for coding agents. Do not add a fallback transport or a plugin that changes this boundary. Keep external connectors optional. Export only explicitly reviewed selections.

## Small kernel and extensions

Prefer an independently installable plugin for a replaceable feature. During design, identify the extension point, requested permissions, settings, supported runtimes and what still works when the plugin is disabled. Reuse the App SDK, project catalog and signed event utilities. Keep feature-specific decisions out of the host. Test activation, update failure, disable and cleanup. Keep identity, authorization, human approval gates, validation, transactions, audit and plugin lifecycle in the trusted host. A plugin cannot add a coding provider, transport or approval bypass.
