# Check Jira Cloud intake before upgrading

[简体中文](jira-visibility.zh-CN.md) · [Connections](connections.md) · [Customer integration](integration.md) · [Design and sources](../design/delivery/jira-visibility.md)

**Before upgrading, test a real, authorized creation sample for each Jira route.** Older builds could accept a missing `issue.fields.security`. A matching new issue now requires explicit JSON `null`. If the field is missing, the endpoint returns `422 jira_security_missing` and stores nothing. Existing project settings, credentials and inbox items stay in place. Historical items cannot be rechecked from the stored summary.

## 1. Confirm the audience and routing

1. Obtain approval for every member of the VibeOne project to see this Jira project’s content. Use a dedicated Jira project. Check [issue security levels](https://support.atlassian.com/jira-cloud-administration/docs/grant-users-access-to-security-levels-in-a-work-item-security-scheme/) separately. A label and an empty security level cannot establish the audience. Avoid projects with mixed access and service desks containing private requests.
2. Match the [project configuration](../../deploy/examples/project.json). Supply a lowercase site such as `https://example.atlassian.net` without a trailing slash, a positive numeric project ID as a string (1–20 digits), an uppercase key (2–32 letters, digits or underscores, leading letter) and a label (1–100 ASCII letters, digits, dots, underscores or hyphens).
3. Use a dedicated [signed administrator webhook](https://developer.atlassian.com/cloud/jira/platform/webhooks/) on `/api/hooks/SHOP/jira`. Replace `SHOP` in the URL with the VibeOne project ID. Select only `jira:issue_created`, include the body, scope JQL to the Jira project such as `project = SHOP` and apply the configured label at creation. Keep the raw JSON bytes and `X-Hub-Signature` intact. Use a separate secret of at least 32 random characters.

## 2. Run the offline check

Use the new source checkout with installed dependencies and Node.js 22.18 or newer. Administrators can also find the command under **集成与插件 → Jira Cloud → 升级前核对收件条件** on configured projects. First check the bundled example. Expect `compatible` and exit code `0`.

```sh
npm run --silent jira:check -- --dir deploy/examples --project SHOP --sample deploy/examples/jira.json
```

Collect representative, approved creation bodies in a protected directory, ideally from an authorized sandbox with equivalent settings. Save one UTF-8 JSON body per file, without headers. Do not upload or commit these samples. Set `INSTANCE` to the directory containing `project.json` (up to 8 MiB) and `EVENT` and `SECOND` to local sample paths. Replace `SHOP` with the VibeOne project ID, which can differ from the Jira key. Supply 1–32 `--sample` options, up to 512 KiB each. Use ordinary files without links. Remove samples under your retention policy.

```sh
npm run --silent jira:check -- --dir "$INSTANCE" --project SHOP --sample "$EVENT" --sample "$SECOND"
```

The checker reads the chosen binding and classifies samples in argument order, starting at `1`. It prints counts and status codes only. It never resolves secrets, contacts Jira, writes intake or opens the database. It cannot verify signatures, live delivery or permissions.

| Status                                    | Operator action                                                                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `compatible`                              | Check live delivery and reader authorization separately.                                                                      |
| `security_missing`                        | Stop this route and follow step 3.                                                                                            |
| `restricted`                              | Leave the item out. Any non-null value, including the string `"null"`, is rejected.                                           |
| `outside_scope`                           | Check site, project ID, project key, issue key and the `self` URL ending in `/rest/api/2/issue/ID` or `/rest/api/3/issue/ID`. |
| `label_missing`, `other_event`            | Check the label at creation and the event subscription. Updates and comments are ignored.                                     |
| `invalid_event`, `oversize`, `unreadable` | Check UTF-8 JSON structure, body size and local file access.                                                                  |

Exit `0` means all samples matched. Exit `1` flags samples to review, including expected exclusions. Exit `2` indicates command arguments (`usage`), local project configuration (`configuration`) or a missing, invalid or ambiguous Jira binding (`binding`).

## 3. Handle omitted security fields and reconcile delivery

Confirm that the signed administrator webhook includes the issue body and no proxy strips fields. Test a fresh, labeled issue. These settings do not guarantee that Jira will serialize an empty security level. If `security` is still absent or you cannot obtain an approved sample, disable the native webhook, retain the pending work upstream and use an approved route below. Never insert `null`, re-sign altered content or lower Jira restrictions to pass the check.

At cutover, compare the upstream list of eligible creations against **收件箱 → Jira**. Monitor response codes at the ingress without logging headers, identifiers or bodies. `401` indicates a signature failure and `403` a target mismatch. [Atlassian’s retry policy](https://developer.atlassian.com/cloud/jira/platform/webhooks/) does not list `422`. Do not rely on automatic redelivery. A skipped item can return success with `ignored: true`. A valid replay of the same Jira site, project ID and issue ID preserves its first receipt.

Have an authorized reviewer approve each excerpt and optional link for the whole project. Select one route per item and check for an existing receipt first. Different channels do not share deduplication keys. Neither alternative binds a Jira conversation or grants Jira posting rights.

For **CloudEvents 1.0**, use a trusted service that enforces the approval decision before submitting any text. Follow [the first ticket example](integration.md) with `POST /api/hooks/SHOP/intake`, `Content-Type: application/cloudevents+json` and the project’s separate `intakeKey` as a Bearer token. Keep `source` and `id` stable on retry. Do not forward the raw webhook.

```json
{
  "specversion": "1.0",
  "type": "io.vibeone.intake.requested",
  "source": "urn:helpdesk:approved",
  "id": "export-219",
  "data": {
    "author": "Support",
    "origin": "Review 219",
    "text": "Approved refund fields",
    "url": "https://example.atlassian.net/browse/SHOP-217"
  }
}
```

For **manual intake**, choose **收件箱 → 录入消息**. Alternatively use a project member’s authorized identity for `POST /api/projects/SHOP/commands`. Supply a unique `Idempotency-Key` and reuse it for retries of the identical command.

```json
{ "type": "intake.add", "text": "Approved separate request", "origin": "Review 220" }
```

## Why comments stay disabled

The [Jira Cloud v3 contract](https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json) does not require `Comment.visibility` or identify the parent. [Child comments inherit restrictions](https://community.developer.atlassian.com/t/important-update-restriction-on-changing-child-comment-visibility-in-jira-cloud/91548). `jsdPublic` addresses service desk audiences and cannot establish Jira group or role permissions. A signature and a successful read by a service account cannot establish project-wide access. Leave Jira comments out of [business replies](source-replies.md). Existing manual feedback requires separate authorization.

## Rehearse without Jira credentials

```sh
npm run verify:jira
npm run build
npm run test:ui -- e2e/jira-visibility.spec.ts
npm run verify:integrations
```

Use a configured Playwright browser. These checks use local fixtures, synthetic signatures and loopback servers. They do not verify a real tenant’s payload, permissions or delivery behavior.
