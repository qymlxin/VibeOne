# Configure project connections

[简体中文](connections.zh-CN.md) · [Install](install.md) · [Integration protocols](integration.md) · [Runtime receivers](runtimes.md) · [Kubernetes](kubernetes.md) · [Read-only objects](kubernetes-objects.md)

For a workspace hosted directly on Linux under systemd or PM2, [recheck service account access](host-install.md#recheck-access-after-every-configuration-change) after any offline configuration activation or rollback and before restarting.

## 1. Choose the destination

Sign in as a project administrator. In **集成与插件 → 配置接入** the default scope is the current project. Search the catalog, add connections, or use **已接入** to replace or remove an item by its stable ID. A replacement is a complete new definition. Omitted options reset to the displayed defaults. Unlisted connections stay as they were. Review rules can be replaced, never removed. Configure local and enterprise identities separately.

To prepare another installation, including from the [demo](http://127.0.0.1:4317/#/VO/connections), choose **为新项目配置** and enter its project code. Set the same code in the setup template and leave overlapping services off. Initialize that template in its own private directory first. Fresh-project plans allow only additions. Their web preview uses an empty project, even if that project code already exists. It does not verify the external destination. Use synthetic values in a demo.

For GitHub Issues, [GitLab Issues](gitlab-replies.md) or Feishu, [review inbound business replies](source-replies.md) separately from any outbound posting rights. Both start disabled.

Before enabling or upgrading [Jira Cloud intake](jira-visibility.md), verify a creation sample locally. Check that `issue.fields.security` is explicitly `null` and that every project member may read the issue.

For [WeCom text intake](wecom-intake.md), assign a dedicated bot, pair each group with its permitted speakers and approve direct users separately. Test with both missing-field exceptions disabled first.

## 2. Build a plan

Use **发布与网关 → 接入向导** for a managed destination. Set separate workspace and receiver origins, the package used by your CI system, an independent health address and a workload. To integrate a custom pipeline instead, select a signed environment and provide its own checks. Use IDs to reference resources. A probe must belong to the same environment. If the CI package is already installed, use that exact name. Confirm which checks are required. Production belongs at the end of a promotion path. For production, choose **JSON 字段匹配** or **纯文本匹配** on a checked HTTP resource. See [business response checks and existing instance upgrades](business-checks.md).

Download **config.json** to the dedicated receiver host before closing the wizard. For gateways, also save the version-specific weights as `routes/<name>.json` in the release source. The initial config is private to the host. Compose, NGINX and Supervisor accept a locally calculated digest or an exact SHA-256 value. Use HTTPS or loopback for browser hashing. Choose **加入接入方案** to add the environment, destination, HTTP probe and optionally CI together. If IDs conflict, correct the inputs or edit the existing entries individually.

For a gateway with several paths, use **添加路径** to set the authorized pool aliases for each prefix. Keep the editing template separate from the private receiver settings. After setup, **调整分流** can generate an offline candidate from the verified version. See [multi-path traffic](gateway-routes.md) for checks, CI packaging and rollback.

For a Linux host, choose **基础设施 → Node Exporter**. Follow the [host capacity guide](node-capacity.md) to select a writable mount, set minima for available memory, storage and inodes, and link the resource to a schedule and environment.

For a service metric, choose **基础设施 → Prometheus**. The [continuous verification guide](prometheus-window.md) covers exact labels, sample gaps, private activation and the post-deployment observation period.

For a public or internal gateway, add **基础设施 → TLS 证书** and **DNS 记录**. The [domain health guide](domain-health.md) includes an importable example, local activation and renewal checks. Expected DNS addresses belong in the private plan and are sent to the workspace for validation.

Open **核对方案**. Check each old ID, new destination, action and credential purpose. Verification posts connection fields to this workspace. The receiver's private paths, local file bytes and upstream addresses are excluded. Never put secrets into any field, URL or expression. Treat the plan, downloads and terminal output as internal data. After confirming, download `SHOP.connections.json`. In-memory drafts expire on a project switch or refresh. Only import files from trusted administrators. An existing-project plan stops working after a configuration revision change.

## 3. Check and activate on the host

Run the commands from the product root as the account that owns the instance. This example assumes project `SHOP` in `.vibeone/SHOP`. Set `D` to the actual instance directory. A project code is independent of its directory name. For multiple projects, use the same instance directory for each plan.

```sh
D=.vibeone/SHOP
F=./SHOP.connections.json
npm run -s connections -- inventory --dir "$D" --project SHOP
npm run -s connections -- plan --dir "$D" --from "$F"
```

Check `previousDestinations`, `destinations`, `policies` and `issues`. For each missing `operator` reference mount a dedicated single-line credential as a private regular file named exactly `$D/secrets/<name>`. Use your secret manager and restrict access to the service account. Avoid links. Do not supply files for `generated` entries. These are newly generated during activation. A preserved execution key remains in place. Use host output for exact filenames, especially after a rollback.

After resolving affected runs, promotions and subscription deliveries, take the normal backup and stop the workspace. Run the plan again. The service and configuration tool share an exclusive local lock. Check that both `missing` and `issues` are empty. Use the full `approval` printed by that review. Keep the plan file and its approval in the change record. A digest identifies the reviewed data. Access controls and change approval belong to your deployment process.

```sh
npm run -s connections -- plan --dir "$D" --from "$F"
# Replace this value after review.
APPROVAL='REVIEWED_DIGEST'
npm run -s connections -- apply --dir "$D" --from "$F" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

For a host receiver, map the signed environment's `SIGN` and `RECEIPT` values to the receiver's `DEPLOY_SIGN` and `DEPLOY_RECEIPT`, and the runtime's `READ` value to `RUNTIME_READ`. For Kubernetes supply a separate limited `KUBE_TOKEN` to the receiver. Keep the cluster read token solely in the workspace. Stage and check the receiver using its own guide before permitting dispatch.

Use one startup method. For a local foreground process run `npm run instance:start -- "$D"`. For the supplied Compose file set `VIBEONE_INSTANCE` to the actual absolute directory and run `docker compose up -d --force-recreate workspace` to refresh the single-file bind mount. With Kubernetes use the [operations guide](operations.md) to update the immutable config and secret versions. Confirm `/readyz`, sign in again and run a read-only probe. Confirm a non-production release and rollback before production access.

## 4. Revert an activation

```sh
npm run -s connections -- history --dir "$D"
ID='HISTORY_ID'
npm run -s connections -- rollback --dir "$D" --revision "$ID"
APPROVAL='REVIEWED_ROLLBACK_DIGEST'
npm run -s connections -- rollback --dir "$D" --revision "$ID" --confirm "$APPROVAL"
npm run instance:check -- --dir "$D"
```

Use the history ID returned by activation, verify `matchesCurrent`, compare the proposed destinations and stop the service before confirmation. Repeat startup and health checks. Only the selected project's reviewed connections are restored. Database records, released applications and credentials are separate. Keep `connection-history/` protected alongside prior secret versions. A failure before atomic replacement can leave unused credentials or a history file. Verify inventory and history, then review again. Never delete a credential needed for rollback.
