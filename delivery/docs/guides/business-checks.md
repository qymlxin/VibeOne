# Verify a business response before production delivery

[简体中文](business-checks.zh-CN.md) · [Connections](connections.md) · [Operations](operations.md) · [Design](../design/delivery/business-checks.md)

Each production environment needs a checked HTTP resource from that environment with an explicit response rule. This applies to signed pipelines, Kubernetes image delivery and managed runtimes. The workflow verifies the entire promotion path before planning. All listed checks remain mandatory. A database ping, host status or successful HTTP status alone cannot satisfy production acceptance. Non-production managed runtimes still require an independent HTTP resource.

## Try the example safely

In **集成与插件 → 配置接入 → 为新项目配置**, enter `CHECK` and import [the sample plan](../../deploy/examples/business-checks.connections.json). Review the three changes for a JSON response, schedule and signed production environment. Preview contacts only the workspace. For an offline check on a new instance, run the following from the delivery module root (`delivery/`) with dependencies installed. The new instance stores a private owner credential. The expected review has two generated credential references and empty `issues` and `missing`. Stop here for a dry run.

```sh
D=.vibeone/check-review
F=deploy/examples/business-checks.connections.json
npm run -s instance:init -- --project CHECK --dir "$D" --name Orders --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## Configure a real target in the browser

1. In **基础设施 → HTTP**, give the resource a stable ID, owner, environment and a fixed read-only business endpoint. The **发布与网关 → 接入向导** has the same response controls. For a custom signed pipeline, include the ID in its environment checks. Change the reserved example names and addresses before deployment.

2. Under **响应验证**, choose **JSON 字段匹配** or **纯文本匹配**. Verify a business operation the service can safely exercise on every GET. Use a public status value. Avoid secrets, customer names and identifiers. Use a dedicated optional Bearer token mounted on the host. Keep plans and host output private.

3. Choose **加入方案 → 核对方案**, inspect each resource and credential purpose, then download the plan. Configure independent operator and reviewer identities before going live. Test dispatch, evidence and rollback on an isolated target first.

The equivalent host resource uses the following fields. A text rule uses `"acceptance": { "kind": "text", "expected": "ok" }`. Omit `acceptance` only for connectivity checks, where HTTP 2xx remains healthy. An explicit rule changes the resource fingerprint and invalidates earlier results.

```json
{
  "id": "orders-ready",
  "type": "http",
  "name": "Orders readiness",
  "environment": "live",
  "owner": "Platform",
  "url": "https://orders.example/readyz",
  "acceptance": {
    "kind": "json",
    "pointer": "/status",
    "expected": "UP"
  }
}
```

- A JSON field path starts with `/` and accepts 1–8 levels with ASCII letters, digits, dots, `_` and `-`. Use a zero-based array index, for example `/orders/0/ready`. Maximum 64 characters per segment and 200 in total. Reserved object keys, escaped pointer syntax and wildcards are rejected. Match a case-sensitive string, boolean `true` or `false`, or a signed 32-bit integer in decimal notation. JSON types must match exactly.

- String and text values have 1–64 ASCII characters, start with a letter or digit and may also contain `.`, `_`, `:` and `-`. A text body may end with a single LF or CRLF. Reject ambiguous JSON names and nesting beyond 32 levels.

## Approve and activate on the host

Use the actual project, directory and downloaded plan. Choose a dedicated HTTPS destination that is independent of deployment and status paths and the Kubernetes control plane. Loopback HTTP is accepted for local applications. Disable caching and redirects. Avoid embedded credentials, query strings and fragments. Restrict workspace egress to trusted services and keep TLS validation enabled.

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- inventory --dir "$D" --project SHOP
npm run -s connections -- plan --dir "$D" --from "$F"
```

Review destinations and `policies[].after`. For an HTTP response rule, compare `acceptance`, `ruleDigest` and the entire `resourceRevision` with the private request. Make any missing credential available under the printed name. Follow [offline activation](connections.md) for backups, active release protection and stopping the workspace. Verify empty `issues` and `missing`, then replace `REVIEWED_DIGEST` with the exact approved digest.

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run -s instance:check -- --dir "$D"
```

Restart the workspace or refresh the deployment mounts using the [operations guide](operations.md). Configure the pipeline with the separately generated signing and receipt keys using a secret manager. Never send the keys through chat, command arguments or a connection plan.

## Upgrade an existing project

Existing configurations retain their old fingerprints until explicitly edited. Use the production self-check and **资源目录** to find connectivity-only checks. Unrelated configuration changes remain possible. Preserve the original approved environment and credentials while a release is active.

| Current state | Procedure |
| --- | --- |
| No active release | In **基础设施 → HTTP**, choose **替换** for an existing checked ID and re-enter the endpoint, ownership, credential choice and response rule. Alternatively add an HTTP check and update the signed environment’s checks in the same plan. |
| Requested or approved | The reviewer can choose **退回开发** before dispatch. Reopen any protected promotion path first. After activation, rebuild and follow the normal reviews. |
| Queued, never sent | An unchanged, eligible pending deployment that lacks policy is cancelled locally before transmission. Its separate audit record and archive contain no pipeline receipt. Check the release history. If a promotion route is still protected, return to development before editing it. |
| Sending, waiting or uncertain | Verify the external pipeline against the attempt ID and require its authenticated receipt. Avoid resending. On failure, request an independently approved rollback to the original target. |
| Successfully deployed before upgrade, still observing | Use the one-time process below. A separately approved rollback is available throughout. |
| Already closed | The existing archive remains readable. Apply the permanent rule before planning a new release. |

### Add evidence for a live deployment

1. For an old production plan with a successful signed deployment receipt and unchanged route, add one HTTP resource under a **new ID** in the same environment. Keep the environment and original checks untouched. Preview and activate only the new resource. Record `policies[].after.resourceRevision` and verify its endpoint and rule privately with the reviewer.

2. A reviewer distinct from both the original applicant and sender opens **发布与运维 → 审批补充检查**. Match the deployment attempt, environment, resource ID and full fingerprint. Enter the basis for approval, confirm the comparison and approve once. A stale fingerprint, a different attempt or an unrelated resource is rejected. The approved extra resource is protected during observation.

3. Repeat every original check and the new check after approval. Resolve linked incidents and recheck. If the application is unhealthy, request a separate rollback. Otherwise choose **确认交付 → 查看档案 → 下载 JSON**. The one-time approval, reason digest and resource evidence are archived with that attempt. After closure, add the extra ID to the permanent environment checklist or upgrade the old checked ID. No future release inherits the one-time approval.

## Interpret results and repeat the checks

Select **立即检查** or use `POST /api/projects/CHECK/probes/orders-ready` with an authenticated session and `{}`. The server uses the configured GET only. The response must be complete HTTP 200, fresh within five minutes by `Date`, without positive `Age`, within seven seconds and 64 KiB of UTF-8. Use `application/json`, a JSON media type ending in `+json`, or `text/plain` according to the rule. A mismatch or service error fails. Missing fields, malformed data, forbidden access, stale timestamps, partial results or a timeout yield unknown. Both outcomes block delivery.

Scheduled checks can open and resolve incidents. Release evidence requires a successful manual result after receipt, approval of any supplement and the latest linked recovery, within ten minutes. Archived business proof contains the method, HTTP 200 status and resource fingerprint. Response bodies, private endpoints, fields, values and credentials stay out of the archive. For local regression use the commands below after building and installing browser dependencies.

```sh
npm run verify:integrations
node --experimental-strip-types --test tests/business-*.test.ts
npm run test:ui -- e2e/business.spec.ts
```
