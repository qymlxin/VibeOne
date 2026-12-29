# Run the private workspace on Linux

[简体中文](host-install.zh-CN.md) · [Design](../design/delivery/host-install.md) · [Instance](install.md) · [Installation files](installer.md) · [Backups](operations.md) · [Application deployments](runtimes.md)

Use a dedicated Linux host with a same-machine TLS proxy and local storage. Choose one process manager. The examples use `shop` for the Linux instance name, `SHOP` for the project, `desk.corp.test` for a private test domain and `4599` for the loopback port. Replace them consistently. The web service has no coding credentials. Install a [worker](worker-service.md) separately if needed.

## Prepare a reviewed build

Start from a verified, freshly unpacked release. Keep this build directory free of credentials, local configuration, datasets and personal tools. On the target Linux architecture, use a non-root build account, Node.js 22.18 or later, npm 10 and an approved registry or cache. This sequence builds the web assets and then retains the production dependencies for the web service. Run it outside the active installation.

```sh
npm ci -w @vibeone/server -w @vibeone/web -w @vibeone/plugin-sdk --include-workspace-root --ignore-scripts
npm run build
npm ci -w @vibeone/server --omit=dev --ignore-scripts
test -f apps/web/dist/index.html
node --version
```

Use the instance procedure to generate and check the company in a separate protected directory. Prepare a dedicated non-root account and matching group `vo-shop` without interactive login. Provision the following paths with your usual host-management tooling. Never grant the service permission to modify the program, configuration, supervisor definition or credential files.

| Location | Preparation |
| --- | --- |
| `/opt/vibeone-shop/current` | Reviewed application tree including `apps/web/dist`, server `node_modules`, contracts, workspaces and scripts. Owned by the administrator, readable by the service. Keep the previous version separately. |
| `/var/lib/vibeone-shop` | Administrator and group `vo-shop`, mode `0750`. Include checked `project.json` and the `secrets` subdirectory. Only that group needs read access, e.g. `0640` files and `0750` directories. |
| `/var/lib/vibeone-shop/data` | Dedicated local directory owned by `vo-shop`, mode `0700`. Initialize once. Preserve on upgrade. |
| `/var/lib/vo-shop-pm` | PM2 only. Private home for the service account, mode `0700`. Treat daemon files, logs and saved environment as sensitive. |

Check source and instance readability under the service account. Use an administrator-controlled Node.js installation at `/usr/local/bin/node` (`local`) or `/usr/bin/node` (`system`). The examples assume the former. Check for existing listeners before proceeding.

```sh
cd /opt/vibeone-shop/current
sudo -u vo-shop env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
  --experimental-strip-types scripts/instance.ts check --dir /var/lib/vibeone-shop
ss -ltn '( sport = :4599 )'
```

## Review the selected files

From a trusted checkout in a private build area, use a destination that does not yet exist for preparation. You can instead place files downloaded from the verified installer in `./handoff` and run only `check`. Supply your own approved parameters independently. The command compares the selected files byte by byte. It does not evaluate their contents or inspect unrelated files, permissions of installed paths, DNS, certificates or running processes.

```sh
npm run host:install -- prepare --dir ./handoff --name shop --hostname desk.corp.test \
  --port 4599 --service systemd --node local
npm run host:install -- check --dir ./handoff --name shop --hostname desk.corp.test \
  --port 4599 --service systemd --node local
```

To include a same-host [HTTPS site](host-proxy.md), append `--proxy nginx` or `--proxy traefik` to **both** commands. The checker inspects the proxy only when this option is present. Prepare the matching listener and certificates separately.

For PM2, replace both `--service systemd` arguments with `--service pm2`. Keep the file private and inspect it before enabling it. A host instance name is independent of project membership.

## Option A · systemd

The system service restricts writes to `data` and private temporary files. Install the reviewed unit at `/etc/systemd/system/vibeone-shop.service` as administrator with mode `0644`. A successful `verify` checks the unit syntax on the chosen host. Test the service before deciding whether to enable it at boot.

```sh
systemd-analyze verify ./handoff/vibeone-shop.service
sudo systemctl daemon-reload
sudo systemctl start vibeone-shop.service
systemctl is-active vibeone-shop.service
curl --fail --silent --show-error http://127.0.0.1:4599/readyz
```

Stop with `sudo systemctl stop vibeone-shop.service`. Check `systemctl is-active` and the port. If the restart limit was reached, resolve the cause, review the private journal and then use `sudo systemctl reset-failed vibeone-shop.service`.

## Option B · PM2

Install an approved PM2 release in an administrator-controlled location. Place `vibeone-shop.pm2.json` at `/opt/vibeone-shop/vibeone-shop.pm2.json`, readable by `vo-shop` and writable only by the administrator. Use an independent PM2 home and a minimal environment from the very first daemon startup. Adapt the executable path in the following shell function to your installation.

```sh
manage_vibeone_shop() {
  sudo -u vo-shop env -i HOME=/var/lib/vo-shop-pm PM2_HOME=/var/lib/vo-shop-pm/.pm2 \
    PATH=/usr/local/bin:/usr/bin:/bin /opt/vo-manager/node_modules/.bin/pm2 "$@"
}
manage_vibeone_shop start /opt/vibeone-shop/vibeone-shop.pm2.json
manage_vibeone_shop pid vibeone-shop
curl --fail --silent --show-error http://127.0.0.1:4599/readyz
```

Keep exactly one fork process. Do not use a shared administrator daemon, watch mode, scaling or rolling reload. Use `manage_vibeone_shop stop vibeone-shop` and confirm shutdown. If changing configuration, remove only the stopped process entry with `manage_vibeone_shop delete vibeone-shop`, then start from the reviewed JSON again. Approve a boot policy separately and verify which process list would be restored.

## Verify continuity and reversal

Allow time for startup. A running process alone is insufficient. Require `/readyz` to return 200, verify a single loopback listener, check the real HTTPS site and perform an authorized login. Create a test requirement on a disposable instance and confirm its identifier and content survive a stop and start. Check file and log permissions. Keep the direct service inaccessible from other hosts.

Before changing manager or version, drain users and background work, stop the service, confirm there is no other startup policy and take a verified backup with a separate copy of the configuration and credentials. Test the new build on a private copy. If migration has occurred, restore the verified pre-upgrade copy in isolation and reconcile later writes before switching back. Never run an older binary on a migrated live database.

On Debian 13 ARM64 with Node.js 22.22, systemd 257 and PM2 7.1.4, the generated unit and declaration ran under a dedicated service account. The service rejected a second writer, preserved `SHOP-1` across both restarts and a change of manager, and checked site names, request origins and login cookies. Repeat these checks on the customer's host.

## Recheck access after every configuration change

Stop the selected service, disable automatic restarts for maintenance and make a verified backup. Finish any offline `connections`, `identity` or `projects` change or rollback before using this procedure. Their private writes can reset file permissions. Stay offline until the actual service account passes `instance.ts check`.

Use this procedure only on the fixed Linux layout above. The program and its dependencies must belong to root and be protected against other writers. Require a private primary group with no other users, a trusted local filesystem without extended ACLs or additional mounts, and no concurrent edits. The instance and credentials directories must be `root:vo-shop` with mode `0750`, `data` must be `vo-shop:vo-shop` with mode `0700`. Keep only root-owned credential files in `secrets` using the supported uppercase names. Use `0600` or `0400` for private files. Only the service group can already have read access. Do not run package manager scripts as root.

Review the first plan. Check the number of active credentials, grants including `project.json`, and revocations. `prepareLease` indicates a missing or incorrectly owned or permissioned empty lease. If approved, paste the printed `approval` digest at `read`. Otherwise cancel with Ctrl+C.

```sh
cd /opt/vibeone-shop/current
review_vibeone_shop_access() {
  sudo env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
    --experimental-strip-types scripts/host-access.ts "$@" --name shop
}
review_vibeone_shop_access plan
read -r approved_access
review_vibeone_shop_access apply --confirm "$approved_access"
review_vibeone_shop_access plan
sudo -u vo-shop env -i PATH=/usr/local/bin:/usr/bin:/bin /usr/local/bin/node \
  --experimental-strip-types scripts/instance.ts check --dir /var/lib/vibeone-shop
```

Expect zero grants and revocations, `prepareLease` false and a successful account check. The helper keeps owner write permissions unchanged, restores access to referenced files and removes group read from retired generations without deleting them. The lease helper runs as the service account. If interrupted, leave the service stopped, resolve the error and review a new plan. After a restart, check readiness, a known record and the affected integration. Inventory and revoke superseded upstream credentials separately.
