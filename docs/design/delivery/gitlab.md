# Signed GitLab tickets

[GitLab webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens) support signing tokens following [Standard Webhooks](https://github.com/standard-webhooks/standard-webhooks) from GitLab 19.0, generally available in 19.1. [Work item event payloads](https://docs.gitlab.com/user/project/integrations/webhook_events/) distinguish issues and other work items. Support the issue subset through the same human intake process as GitHub. Older installations can still use a trusted CloudEvents gateway.

Bind each project to one GitLab project ID, exact HTTPS repository page and private signing token. Verify the original JSON bytes, signed ID and timestamp with the official Standard Webhooks library before extracting fields. Require the current five-minute window. Do not accept a static secret header. Check the signed project identity even if delivery headers look correct. [Verified GitLab replies](gitlab-replies.md) adds an opt-in check for new top-level issue comments. Acknowledge other event kinds and actions without storing them. Ignore confidential issues and require an explicit non-confidential marker.

Process open or reopen. Deduplicate using the configured instance, GitLab project ID and project-local issue number. The first intake stays immutable. Store only the repository label, issue number, event username, title and bounded description. Build the source link from trusted settings. The payload cannot start a coding run or authorize an action. Avoid enabling this integration if non-confidential issues may contain material outside the VibeOne membership boundary.

Reuse the integration status row and selectable inbox item in both themes. Show configured or disabled, reveal no token and keep the existing empty, loading, keyboard and retry behavior. Verify combined GitLab and chat selection, signed replay and source attribution without vendor requests.

The Chrome study verified the light integration list, keyboard selection of a GitLab issue in a 320px dark inbox and a combined draft with a Feishu message.

## Test sender dependency

The test and loopback sender import Standard Webhooks directly. Declare the sender explicitly in the root development dependencies at 1.3.0 and keep the receiver on 1.4.2 in the service. Exercise the wire format across these versions. This keeps installation independent of transitive dependencies from the coding SDK. The service-only build must resolve its own copy. No UI changes.
