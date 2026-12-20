# Host the VibeOne workspace on a Linux machine

[简体中文](host-install.zh-CN.md) · [Installer](installer.md) · [Managed application targets](runtimes.md) · [Instance lease](continuity.md)

## Operating model

Some customers have dedicated Linux hosts and a local TLS proxy. Add a hosting option for VibeOne itself. Keep the existing independent receiver for deploying customer workloads. [Gitea's service guide](https://docs.gitea.com/installation/linux-service) separates preparation from enabling the unit. The [systemd execution manual](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) describes file access boundaries. [PM2 declarations](https://pm2.keymetrics.io/docs/usage/application-declaration/), its [fork implementation](https://github.com/Unitech/pm2/blob/master/lib/God/ForkMode.js) and [termination behavior](https://pm2.keymetrics.io/docs/usage/signals-clean-restart/) inform the single-process JSON alternative.

One company uses one dedicated non-root account, one source tree with built assets, one instance directory and one process. Keep a distinct origin, port and dedicated account per installation. Use `vo-<name>`, `/opt/vibeone-<name>/current` and `/var/lib/vibeone-<name>`. The latter holds the checked `project.json`, mounted `secrets` and writable `data`. Only the data directory needs write access from the service. Use the existing database lease and graceful shutdown on SIGINT or SIGTERM. Upgrades stop the old process before switching. Do not use clustering, rolling reloads or multiple supervisors for one directory.

A systemd system service uses a fixed user, restrictive file permissions, read-only source and credentials, a bounded restart policy and no additional capabilities. PM2 uses one direct fork, an absolute Node.js executable, no watch, a bounded restart policy and time to drain. Use a private PM2 home outside the instance and a clean environment. Both serve HTTP only at `127.0.0.1` with the exact public HTTPS origin. TLS and forwarded headers belong to an independently reviewed same-host proxy. Never put credentials, model keys, database contents or writable code into a generated file.

## Before preparing files

Accept a lowercase instance name of at most 24 letters, digits and internal hyphens, starting with a letter. Require a real DNS name and unprivileged TCP port, with the existing Compose constraints. Offer only `/usr/local/bin/node` and `/usr/bin/node`. Render one service file and optionally a matching NGINX or Traefik file. The browser downloads one reviewed file at a time. The host command can prepare these in a new private directory or compare approved bytes against independent parameters. Neither path installs dependencies, starts a service, invokes a shell from the application, manages certificates or changes a running proxy.

## Interaction and verification

Extend both the signed-in and standalone installation pages with a Linux host option. Retain the surrounding brand, existing two-column file review, keyboard focus and light and dark colors. An explicit return restores the previous installer draft. Show the selected service or proxy file, instance, domain and port in an editable list, an account and path summary, single-writer guidance and same-host TLS requirements. Switching the file keeps shared fields. An invalid field receives focus. On review show exact text and a check command, require a fresh acknowledgment and retain the edit action after a failed download. Stack on small screens.

Verify the prototype on phones, tablets and desktop before implementation. Reject injection, invalid numbers, mixed or missing files and stale checks. Test the packaged page offline plus authenticated access. In a disposable Linux machine, verify both process supervisors behind real TLS proxies, restart and persistence, incorrect Host and Origin, stopped or absent services and failed startup with an occupied instance.

## Restore least privilege after maintenance

Offline tools create private files with mode `0600`. Replacing a root-owned configuration or adding a credential can therefore make the next service start fail. Keep these private defaults across other installation methods. Add an explicit, local Linux maintenance command with a read-only plan and a confirmation bound to this instance, Unix identities, configuration and file metadata. No web endpoint or remote execution.

Use the existing instance naming rule. Restrict work to fixed paths on an administrator-controlled local filesystem with a dedicated group and no extended ACLs. Allow group read only on the current configuration and credentials actually resolved by the server. Retire previous generations by clearing group read, keeping the files for rollback. Reject links, unexpected owners or modes, invalid settings and ambiguous lock files. Count changes without emitting credential names, values or individual hashes. Never recursively change permissions.

Stop the manager first. A zero-length administrative lease file left by initial setup can be reassigned through a checked descriptor. The service account holds the regular SQLite lease while the administrator revalidates the plan and changes checked file descriptors. Preserve file contents and owner write bits, revoke old reads first and activate configuration last. A failure may leave a subset changed. Keep the service stopped, re-plan and verify as the actual service account before restarting. Test active lock, stale confirmation, links, rotation and rollback with two Linux identities.

References include [Node.js file descriptors](https://nodejs.org/docs/latest-v22.x/api/fs.html), [Linux ownership](https://man7.org/linux/man-pages/man2/fchown.2.html), [SQLite locking](https://www.sqlite.org/lockingv3.html) and [Gitea dedicated service accounts](https://docs.gitea.com/installation/install-from-binary).
