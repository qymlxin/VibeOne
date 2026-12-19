# Operations and recovery design

## Install

Initialize a new private directory with a reference-only project configuration, random secrets in separate files and a data directory. Channel keys are opt-in. Never print generated values or overwrite an existing instance. Check configuration, mapped credentials and project counts offline. Resolve files from a chosen secret mount, or use individual environment variables for standalone setups.

Use a single writer and local persistent storage as required by [SQLite WAL](https://sqlite.org/wal.html). Compose binds to loopback by default. A Kubernetes [Recreate deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#recreate-deployment) owns one block-backed volume. Expect downtime on upgrades. Serve built static assets with the API. Keep SDK workers on separate trusted hosts. No Docker socket, cluster-admin credential, customer secret or repository is embedded in the image.

## Recovery

Use the [online SQLite backup API](https://www.sqlite.org/backup.html) to create a consistent snapshot in a new directory. Record a digest, schema and high-water mark. Validate integrity before accepting a snapshot. Protect snapshots as customer data. An unkeyed checksum only detects unintended corruption. Keep credentials, configuration and worker repositories separately backed up.

Restore only into a fresh directory. In one transaction interrupt active runs, discard leases and queued prompts, stop unresolved plugin deliveries and mark outstanding pipeline requests for reconciliation. Record recovery in each affected project. Keep the original database for rollback. Compare receipt, audit and upstream event history before switching traffic. Test with a live writer, intentionally altered copy, repeated destination and restart.
