# Jira Cloud intake and a channel filter

[Jira Cloud webhooks](https://developer.atlassian.com/cloud/jira/platform/webhooks/) describe administrator webhooks with a secret, a WebSub-style `X-Hub-Signature` and `jira:issue_created`. [Sentry’s Jira integration](https://github.com/getsentry/sentry/blob/master/src/sentry/integrations/jira/integration.py) models project mappings and external issue keys. VibeOne will support one explicit mapping per project and first delivery only. A work item enters triage. VibeOne never writes back, grants access, creates tasks or invokes AI from this webhook.

## Trust and data minimization

Use a dedicated administrator webhook and an approved project whose contents all VibeOne members may see. Limit the Jira subscription to creation and the project using JQL. Require an explicit routing label in the signed payload on creation. A label is a routing rule, never an access control. Require `issue.fields.security` to be explicitly `null` and skip restricted issues. For matching labeled creations missing that field, return `422 jira_security_missing`. Follow the [pre-upgrade check](../../guides/jira-visibility.md) and avoid mixed-access projects and service desks containing private tickets.

At `POST /api/hooks/:project/jira` require the raw JSON bytes and HMAC SHA-256 in `X-Hub-Signature`. Use a unique secret reference, canonical HTTPS `<site>.atlassian.net` origin, numeric project ID, uppercase project key and one configured label. Check signed fields including the issue’s `self` URL (`/rest/api/2/issue/ID` or `/rest/api/3/issue/ID`), project, key prefix and ID. Reject other bindings. Acknowledge unrelated event kinds, missing labels or restricted items without recording their content. Deduplicate by site, project ID and issue ID even if a key changes. The sender signature does not establish freshness. Preserve the first intake record and never reapply an event to a requirement.

Display the issue key, the event actor’s display name or a generic Jira attribution, summary and limited plain text. For [Atlassian Document Format](https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/) version 1, bound traversal and read only text nodes, line breaks and block structure. Skip cards, identities, marks, media, links in attributes and attachments. Treat plain strings as text. Derive `/browse/KEY-123` from the approved site without following URLs. Never persist the raw webhook, account IDs, custom fields, comments or secret.

## Interface and prototype

Add one Jira Cloud row to integrations with configuration status and project key. Offer an accessible native source selector beside the existing state filters, wrapping above search on phones. Default to all channels. Pass `source` for intake queries only. Intersect state, source and text before counting and pagination. Include prior messages even for a disabled integration. A channel or text change preserves explicit selections for cross-source merging. A state change clears them. Show the selection total, preview and clear actions. Reuse list skeleton, failed request retry and the empty state with a clear-filter action.

Verify the prototype in Chrome before implementation. Check keyboard-only Jira and Feishu selection, a filtered empty view and recovery, mixed-source drafts, both themes, narrow and wide screens. Exercise signed requests, Unicode, filtering across pages, replay, disclosure boundaries and failure cases locally, with no vendor credentials.

Chrome study passed. Inspected a 320px dark Jira selection and a 900px light mixed selection. Keyboard entry, an empty search, focus restoration and the resulting draft passed the seven-width study.
