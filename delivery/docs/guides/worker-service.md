# Manage one coding worker with systemd

[简体中文](worker-service.zh-CN.md) · [Engine acceptance](sdk-acceptance.md) · [Workflows](workflow.md) · [Design](../design/delivery/worker-service.md)

Use a trusted, dedicated Linux host per project with a system manager that supports `LoadCredential` and the `%d` credential directory. Tested on Debian 13 ARM64 with systemd 257, Node 22.22 and Git 2.47. Check the service definitions on your host. Do not attach the VibeOne database, host control sockets, personal files or release credentials. Enforce outbound access policy separately. Keep the repository free of secrets and untrusted setup scripts. A process under the worker account can potentially read its own files and credentials.

## Prepare and compare

In **AI 执行 → 执行器接入**, a project administrator selects the official SDKs provisioned on this host. Choose **Linux 服务** and download the current plan. Verify it independently. The following example uses `SHOP`, read-only Codex and a new directory. Obtain the real project ID and HTTPS origin from a trusted deployment record. Use the verified VibeOne source at the same release as the server. Install from the locked dependencies as an unprivileged build user.

```sh
npm ci --workspace=@vibeone/runner --omit=dev --include=optional --ignore-scripts
export VIBEONE_PROJECT=SHOP
export VIBEONE_ORIGIN=https://delivery.example.com
npm run worker:systemd -- --from "$HOME"/SHOP.worker.json \
  --project "$VIBEONE_PROJECT" --origin "$VIBEONE_ORIGIN" \
  --engines codex --access read-only --dir "$HOME"/SHOP-worker-units
```

Allowed engine values are `codex`, `claude` and `codex,claude`. Only an approved editing project uses `--access workspace-write`. Default Node is `/usr/local/bin/node`. Use `--system-node` for `/usr/bin/node`. Install a trusted supported Node 22.18 or later at the chosen path. `--share-diff` explicitly enables filtered previews. `--private-ca` adds `/etc/vibeone-worker/platform-ca.pem` to the platform client's certificate authorities. This does not change vendor URLs. Never disable TLS checks.

The generator writes three service units and `worker.json`. Verify each unit, the normalized plan, its reported `planSha256` and the independent host settings. The output is private and contains no key material. Stop on any error or mismatch. Never install partial output or mix versions.

## Install on the isolated host

Provision a non-login `vibeone-worker` system user and group without administrative rights. Use an empty home and no other workloads for this account. The following layout assumes a fresh host. Arrange any changes to an existing host with its operator first.

| Path | Preparation |
| --- | --- |
| `/opt/vibeone-worker` | Verified worker installation with its locked dependencies. Owned by the administrator and readable by the service. Keep credential files elsewhere. |
| `/srv/vibeone-repository` | Clean trusted local Git source with committed HEAD and no embedded credentials. Use the worker account as Git owner. It is read-only in the service. |
| `/var/lib/vibeone-worker` | Private persistent directory owned by the service user, mode 0700. Preserve checkouts through restarts and upgrades. |
| `/etc/vibeone-worker` | Root owned, group `vibeone-worker`, mode 0750. If using a private CA, install the approved PEM certificate bundle here, readable by the service. |
| `/etc/vibeone-worker/secrets` | Root owned, mode 0700. Install separate regular files with mode 0600 named `runner` for the project runner token and exactly the selected `codex` and/or `claude` API keys. One secret per file. |

From the reviewed output directory, install the matching set. Inspect every verification warning and resolve missing or ignored options before starting. Keep root-level overrides under change control.

```sh
sudo install -o root -g vibeone-worker -m 0640 worker.json /etc/vibeone-worker/
sudo install -o root -g root -m 0644 vibeone-worker-check.service \
  vibeone-worker-probe.service vibeone-worker.service /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/vibeone-worker-check.service \
  /etc/systemd/system/vibeone-worker-probe.service /etc/systemd/system/vibeone-worker.service
sudo systemctl daemon-reload
```

## Check before polling

Offline checkout runs in a separate network namespace. Expect `localCheckout` to equal `verified`. A zero exit code and `platform` equal to `verified` on the second check confirm the authenticated project policy. These checks do not call a vendor or take a lease.

```sh
sudo systemctl start vibeone-worker-check.service
sudo journalctl -u vibeone-worker-check.service -n 10 --no-pager
sudo systemctl start vibeone-worker-probe.service
sudo journalctl -u vibeone-worker-probe.service -n 10 --no-pager
```

**The live worker can immediately claim queued tasks and incur charges.** After approval check the queue, provider budgets, network boundary and repository again. Start only the live worker. Confirm a current heartbeat. Use an independently authorized read-only synthetic task before opening access to the team. See [SDK acceptance](sdk-acceptance.md) for provider checks.

```sh
sudo systemctl start vibeone-worker.service
sudo systemctl status vibeone-worker.service
```

The service has no automatic restart. It is initially disabled at boot. Enable it only after separate approval for unattended starts. For a change or rotation, stop new work and wait for active work to finish. Run `sudo systemctl stop vibeone-worker.service`, check leases, preserve workspaces and replace credentials using the enterprise secret process. Regenerate the full set for any policy or file change. Repeat both preflights. To back out, stop polling, restore the previously approved installation, unit files and matching plan, reload systemd and validate against current permissions. Never restore revoked keys.

The isolated test covered all three services, HTTPS against a disposable VibeOne instance, an empty queue, policy mismatch, changed plan, missing credential, restoration and graceful shutdown. There were no SDK tasks. Customer credentials, vendor access and paid execution still require separate acceptance.
