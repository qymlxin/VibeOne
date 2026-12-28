# Verify GitLab comments for human review

[简体中文](gitlab-replies.zh-CN.md) · [Connection plans](connections.md) · [Business replies](source-replies.md) · [Protocol design](../design/delivery/gitlab-replies.md)

Add verified, top-level GitLab issue comments to **收件箱 → 业务回复**. A product member or administrator reviews the original, selects a question and writes a separate conclusion. Receipt gives no permission to post, start an AI run, send a notification or create work. The option starts off. Existing issue intake can remain in place without it.

**Check before enabling.** [Signing tokens](https://docs.gitlab.com/user/project/integrations/webhooks/#signing-tokens) are generally available from GitLab 19.1. GitLab still marks [`Query.note`](https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/graphql/types/query_type.rb) experimental. Require the complete query and signed fields below on the exact target release. A version number alone cannot establish compatibility. Retest after GitLab upgrades. Leave replies off if the controls or fields cannot be verified.

## 1. Choose a project and principals

- Use a dedicated GitLab project whose ordinary comments and issue text are approved for **all** readers of the corresponding VibeOne project. Check restricted membership, guests, future invitations, exports, backups and retention. The webhook may carry other content before filtering. Confirm the permitted ingress boundary and disable payload logging at the proxy. Keep other material in a different project.

- Use the exact HTTPS project page without a trailing slash, query, credentials or `.git`. The GitLab API must run at the same origin under `/api/graphql`. Installations that require a URL prefix or redirect are outside this adapter. Allow outbound HTTPS only to the approved GitLab service. Enforce certificate verification.

- Create a dedicated, expiring [project access token](https://docs.gitlab.com/user/project/settings/project_access_tokens/) with only [`read_api`](https://docs.gitlab.com/api/graphql/#authentication) and the least role that can read these fields. Verify the numeric account ID with GitLab’s [current-user API](https://docs.gitlab.com/api/users/#retrieve-the-current-user) through your approved administrative tooling. VibeOne checks the returned reader ID on every query. Token grants and expiry remain the operator’s responsibility.

- Allow 1–100 distinct numeric IDs of active people. Remove accounts used by automation, even if registered as regular users. Exclude the reader and the separate posting account. A human account flag cannot prove who operated that account.

## 2. Approve the connection on the host

Under **集成与插件 → 配置接入 → GitLab Issues**, add or fully replace the connection. Keep every option you intend to retain. Select **接收业务回复**, enter the reader and author IDs and confirm the audience last. Any edit clears that confirmation. Only when **允许人工回告业务方** is enabled as well, supply the other account ID for manual posting. Never enter tokens in the form.

Follow the [host activation and rollback steps](connections.md). In the host plan, check the project page and the exact `/api/graphql` destination, `audienceApproved`, `replyAuthors` count and `inboundReplyDigest`. Compare the actual account list against the private plan. Place the read token in the private `operator` file with purpose `VERIFY`, and the optional write token in its own `COMMENT` file. Use the exact reference names shown. The host generates the signing key. Keep each token separate across projects and purposes. Back up, stop the writer, apply the reviewed plan, check the instance and restart.

For direct configuration the following project fragment enables receipt without posting. The ID and account values are examples. `secret` and `token` are private file references. If you add `gitlab.feedback.token` for manual posting, also set `gitlab.replies.serviceId` to its distinct numeric account ID. Remove both posting fields to return to receipt only.

```json
{
  "gitlab": {
    "projectId": 42,
    "projectUrl": "https://gitlab.example/team/orders",
    "secret": "SHOP_GITLAB_SIGN",
    "replies": {
      "token": "SHOP_GITLAB_READ",
      "readerId": 61,
      "authors": [71, 72],
      "audienceApproved": true
    }
  }
}
```

## 3. Connect the signed events

Configure a dedicated [project webhook](https://docs.gitlab.com/api/project_webhooks/) with URL `https://vibeone.example/api/hooks/SHOP/gitlab`. Replace the host and `SHOP`. Set the full `whsec_` signing token corresponding to `gitlab.secret`, encoding exactly 32 bytes. Keep TLS verification on. Enable `issues_events` and `note_events`. Disable confidential issue and confidential note events and unrelated triggers. Use GitLab’s default JSON format. Preserve the raw bytes and the `webhook-id`, `webhook-timestamp`, `webhook-signature` and `X-Gitlab-Event` headers. A static `X-Gitlab-Token` is insufficient.

1. Subscribe before creating a test issue. For a new binding the [work item](https://docs.gitlab.com/user/project/integrations/webhook_events/#work-item-events) must use `Issue Hook`, `object_kind=issue`, `event_type=issue`, `action=open`, `type=Issue`, `confidential=false` and a matching project. Require the immutable ID, project-local number `iid` and `created_at`. The signed timestamps and both newly created objects must each be within five minutes of their respective receipt. Reopens still follow ordinary intake. They cannot grant reply authority to existing records or reconstruct historical links.

2. From an approved account add a **new top-level text comment** to that issue. The [comment event](https://docs.gitlab.com/user/project/integrations/webhook_events/#comment-on-an-issue) must have `Note Hook`, `object_kind=note`, `event_type=note`, `action=create`, `noteable_type=Issue`, `internal=false`, `system=false`, `issue.type=Issue` and `issue.confidential=false`. Require matching IDs and comment URL, equal creation and update times and up to 12,000 UTF-16 code units of plain text. Missing visibility evidence, edits, nested discussions, attachments, merges, imports and automated or self-authored feedback fail the checks.

3. A matching original and policy allow **one** same-origin `POST /api/graphql`. The variables use `gid://gitlab/Issue/<id>` and `gid://gitlab/Note/<id>`. Use the immutable value from `issue.id`. Both project ID and issue ID must fit a positive GraphQL `Int` through 2,147,483,647. Confirm this exact query in the approved sandbox with the intended reader. The selected fields contain no text body, email or display name.

```graphql
query VibeOneVerifyIssueNote($issue: IssueID!, $note: NoteID!) {
  currentUser {
    id
    active
  }
  issue(id: $issue) {
    id
    iid
    projectId
    confidential
  }
  note(id: $note) {
    id
    noteableType
    noteableId
    internal
    system
    imported
    createdAt
    updatedAt
    lastEditedAt
    lastEditedBy {
      id
    }
    author {
      id
      active
      bot
      human
    }
    project {
      id
      fullPath
    }
  }
}
```

Require the same project path and IDs, an active matching reader and a matching author with `active=true`, `human=true` and `bot=false`. The issue must still be non-confidential, the note non-internal, non-system and non-imported. The times must agree at GitLab’s precision and `lastEditedBy` must be explicitly null. Missing, hidden or contradictory fields never admit a reply. No fallback query or automatic retry is used.

## 4. Acceptance and recovery

Run the offline checks from a development checkout with the locked dependencies. The checks sign synthetic events and mock GitLab reads. They never use a real tenant.

```sh
npm run verify:gitlab-replies
npm run build
VIBEONE_TEST_PORT=47931 VIBEONE_BROWSER=chrome npm run test:ui -- e2e/gitlab-replies.spec.ts
```

In an authorized test tenant, verify exactly one pending record for the first ordinary comment, the original link, no duplicate on redelivery, no access for viewers, and a separate human decision under [business replies](source-replies.md). Check unauthorized authors and internal or confidential sources with non-sensitive test markers. Verify that no marker is stored or forwarded. Test a revoked reader, a blocked route and the TLS policy. A passing simulation does not verify these tenant properties.

| Response                   | Operator check                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `200` with `id`            | Check `duplicate` and the corresponding queue row.                                                                                                                                  |
| `200` with `ignored`       | Check the activation time, original, exact event fields, reader and author policies. No automatic backfill.                                                                         |
| `400`, `401`, `403`, `413` | Check JSON, key, signature headers, clock, allowed project and the 512 KiB request limit.                                                                                           |
| `409`                      | The comment ID is already bound to another original. Investigate the source.                                                                                                        |
| `429`                      | Per project allow four concurrent reads, eight waiting redeliveries and sixty starts per rolling minute. Each server allows sixteen concurrent reads. Other HTTP limits also apply. |
| `503`                      | Check the reader’s token, query support, DNS, TLS and redirects. Each read permits four seconds and 32 KiB of JSON. Provider details stay private.                                  |

When rotating or disabling, stop comment delivery first. Remove or replace the reply scope, apply the reviewed plan and restart. Update the matching GitLab signing token after replacement. Verify the new delivery with a fresh test issue, retire prior tokens under the rollback policy and review the project audience again. Verification applies at receipt time. Local evidence and backups survive later edits, deletions and permission changes. Use your approved retention and removal process.

Jira Cloud keeps its existing issue intake and manual feedback. [Nested comment visibility](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/) can be inherited. A [service request comment](https://developer.atlassian.com/cloud/jira/service-desk/rest/api-group-request/) marked public can have an audience limited to that request. VibeOne therefore leaves Jira comment intake disabled.
