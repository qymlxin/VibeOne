# Operations and recovery design

## Install

Initialize a new private directory with a reference-only project configuration, random secrets in separate files and a data directory. Channel keys are opt-in. Never print generated values or overwrite an existing instance. Check configuration, mapped credentials and project counts offline. Resolve files from a chosen secret mount, or use individual environment variables for standalone setups.

Use a single writer and local persistent storage as required by [SQLite WAL](https://sqlite.org/wal.html). Compose binds to loopback by default. A Kubernetes [Recreate deployment](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/#recreate-deployment) owns one block-backed volume. Expect downtime on upgrades. Serve built static assets with the API. Keep SDK workers on separate trusted hosts. No Docker socket, cluster-admin credential, customer secret or repository is embedded in the image.

## Recovery

Use the [online SQLite backup API](https://www.sqlite.org/backup.html) to create a consistent snapshot in a new directory. Record a digest, schema and high-water mark. Validate integrity before accepting a snapshot. Protect snapshots as customer data. An unkeyed checksum only detects unintended corruption. Keep credentials, configuration and worker repositories separately backed up.

Restore only into a fresh directory. In one transaction interrupt active runs, discard leases and queued prompts, stop unresolved plugin deliveries and mark outstanding pipeline requests for reconciliation. Record recovery in each affected project. Keep the original database for rollback. Compare receipt, audit and upstream event history before switching traffic. Test with a live writer, intentionally altered copy, repeated destination and restart.

## Monitoring profiles

The [Prometheus scrape configuration](https://prometheus.io/docs/prometheus/latest/configuration/configuration/) and [Alertmanager receiver](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config) use distinct mounted bearer credentials over HTTPS. Only explicitly labeled project alerts enter that project's receiver. Use individual groups so recovery is never hidden by group truncation. Preserve the customer's existing routes. Include a sample workload alert and a rule test covering firing and recovery. Do not turn an incident gauge into a new incident about itself. Limit [Kubernetes RBAC](https://kubernetes.io/docs/reference/access-authn-authz/rbac/) to reading a single named Deployment. Leave bindings to the cluster administrator. Validate the static files offline with upstream checkers.

### Live local monitoring exercise

Use optional host-installed upstream binaries in a separate exercise. Generate a temporary project, bind all listeners to loopback, disable clustering, use random credentials and ports, and substitute only local targets in private copies of the static profiles. Check the effective configuration with upstream tooling. Introduce a service outage, observe a real Alertmanager delivery, restore the service and verify an authenticated recovery for the same occurrence. Verify a fresh Prometheus query through the service probe. Stop child processes and clean up isolated data, including on failure. Never run deployment tools or use customer configuration.

## Runtime image boundary

[npm ci](https://docs.npmjs.com/cli/v10/commands/npm-ci/#install-strategy) can install a production package inside an individual workspace when another workspace needs a different version. The [service stage](https://docs.docker.com/build/building/multi-stage/) must retain both the root production tree and the server workspace from the dependencies stage. Never copy the builder’s full workspace or the host’s dependency directories. Check the actual server imports under the restricted runtime user, verify that neither coding SDK resolves, and exercise loopback routes directly even when the VM uses an outbound proxy. Recreate the service from the same bind mounts and confirm the original project and data remain available.

## Validate real resource integrations

For a repeatable Linux exercise, start [node_exporter](https://github.com/prometheus/node_exporter) with just the memory collector and [Loki with filesystem storage](https://grafana.com/docs/loki/latest/configure/examples/configuration-examples/) in a private temporary directory. Bind random ports only on loopback. Check the actual memory reading. Send synthetic entries over the [Loki API](https://grafana.com/docs/loki/latest/reference/loki-http-api/). Verify that the error threshold changes the result, that no raw log is returned, and that a disconnected source cannot pass. Keep these optional processes outside the server and always stop them.

For cluster validation, use a disposable [K3s server](https://docs.k3s.io/cli/server) without host mounts, existing contexts or external listeners. [Import the local image](https://docs.k3s.io/add-ons/import-images), apply the base as a server-side dry run and test the real workload with a lab-only volume when [ReadWriteOncePod](https://kubernetes.io/docs/concepts/storage/persistent-volumes/) is unavailable. Separately exercise the API probe with a short-lived credential granted only the named deployment via the [example Role](../../../deploy/examples/monitoring/role.yaml). Verify readiness, scaling to zero and denial on another object. Keep lab storage substitutions out of the production base.

The K3s trial reproduced a startup conflict when the Service existed first. [Kubernetes service discovery](https://kubernetes.io/docs/tutorials/services/connect-applications-service/) can inject `VIBEONE_PORT=tcp://…`, overriding the numeric port set by the image. Disable service links on the Pod and bind the application port explicitly to the declared port. Preserve number validation in the server. Verify startup with the existing Service, then write through the Service and read after a replacement Pod.

For the second storage trial, install the [Kubernetes CSI hostpath sample](https://github.com/kubernetes-csi/csi-driver-host-path) only in the disposable VM. Use a fresh namespace and unmodified PVC, Deployment and Service. Confirm dynamic binding, readiness, retention on Pod replacement and exclusion of a second Pod. The sample driver is for testing only. This does not certify a customer's storage class, backups or failover.
