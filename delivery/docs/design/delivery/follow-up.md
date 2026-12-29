# Follow-up work from scope changes and incidents

[GitLab linked issues](https://docs.gitlab.com/user/project/issues/related_issues/) make a connection navigable from both sides. [Google SRE on postmortems](https://sre.google/sre-book/postmortem-culture/) emphasizes acting on incident lessons. Display direct follow-ups in the requirement itself, including pending work created after delivery.

## Two paths

- Product staff create a fresh scope from an existing confirmed requirement, even after delivery. The optional `follows` field of `requirement.create` captures the project-local origin ID, its exact version and a reason. Check membership, version and phase inside the creation transaction. Record both directions in the audit log. The new requirement starts at definition with its own owner, criteria, tasks, code checkout, approvals and releases. No assignment, credential, task or evidence inheritance. Its own future archive references the origin version and a hash of the reason.

- Incident response can already convert an incident into one inbox record. When that record is attached to a different requirement, join the actual incident and linked inbox item using the internal project and record IDs. Show the original and follow-up from either requirement. Resolve the connection even for old records and incidents linked later. Ignore unresolved references, self-links, unprocessed tickets and manual text matching an ID.

Links only describe provenance. Never rewrite the original, re-open it, replace a frozen archive or alter execution dependencies. Each incident represents a distinct reason, including when multiple incidents point to the same item. Use indexed SQLite projections and a member-only, 40-row page at `/api/projects/{project}/requirements/{id}/links`. Provide a two-row preview in detail. No graph traversal.

## UI and checks

Place a compact related-work list between source and activity. Show direction, mechanism, live stage, title, reason and a route to the other overview. A longer list opens the paginated dialog. Reuse the definition form with a visible origin and a mandatory reason. Keep the source version when edits race. Provide cancel, keyboard return, loading, failure, retry and empty states. Verify `#follow-up` in light, dark and narrow layouts before implementation. Test stale and cross-project origin, old records, later links, same-target exclusion, archive stability and reload.
