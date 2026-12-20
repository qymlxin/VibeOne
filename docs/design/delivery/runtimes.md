# Host deployments and gateway traffic

Keep the approved requirement, independent review, signed CloudEvent, durable attempt and post-release checks shared with Kubernetes. Each environment has a single write target. A promotion path can connect separately approved steps with the same verified artifact. A workspace never needs a Docker socket, SSH key, privileged unit manager or remote command input.

## Operator contract

A dedicated receiver runs near its target under a separate OS account. The operator pins the engine, named workload, scope, package and SHA-256 fingerprint of its local profile. Credentials for dispatch, receipts and authenticated live reads are distinct. CI attests a package URL with an immutable OCI manifest digest. The previous digest is mandatory and different. Both versions must be staged and verified before mutation. Host and routing bundles bind an ordered file inventory to an OCI manifest. No extraction from network data, downloads of scripts or shell evaluation.

Use the declared service boundaries found in [Coolify](https://github.com/coollabsio/coolify), [Dockge](https://github.com/louislam/dockge) and [Capistrano](https://capistranorb.com/documentation/getting-started/structure/).

- [Docker](https://docs.docker.com/reference/cli/docker/container/run/) and [Podman](https://docs.podman.io/en/latest/markdown/podman-run.1.html) · replace a dedicated labelled stateless container with fixed ports and isolation settings, preserving the previous instance until verification. [Compose](https://docs.docker.com/reference/cli/docker/compose/up/) · one service in a pinned local project, no builds, pulls or dependencies. [Swarm](https://docs.docker.com/reference/cli/docker/service/update/) · a named replicated service, verify convergence.

- [PM2](https://pm2.keymetrics.io/docs/usage/application-declaration/) and [systemd](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html) · atomically switch the current release link. Reload the named app or restart a user unit. Check manager status and the release marker emitted by the running service.

- [NGINX](https://nginx.org/en/docs/control.html) and [Traefik](https://doc.traefik.io/traefik/reference/install-configuration/providers/others/file/) · render one HTTP virtual host and path prefix. Release inputs select named upstreams and weights from a host allowlist. Validate the NGINX configuration before reload, restore the previous file on invalid syntax. Use Traefik’s watched directory. Verify managed bytes and request the route through the running gateway with the real Host header. TLS termination and certificates stay with the edge operator.

## Decision and recovery

A candidate check previews the active version and the proposed change. The operator can reuse the observed digest. The receiver repeats preflight at execution and rejects drift, missing releases, mismatched profiles or duplicate work. Persist intent before changing the target. When a result is ambiguous, hold the journal and permit read-only reconciliation or receipt redelivery. A verified unhealthy release must allow separately approved rollback. Check live identity and health again after receipt along with a separate business probe. Preserve the effective binding and checks as delivery evidence.

## UI and validation

Use the existing release form and delivery record. Lead with engine, target and scope, then active → candidate change, expandable package and profile, and a labelled fallback. Surface unsupported inputs, loading, missing samples, verification failures and stale versions inline. Avoid revealing private paths, variables, origins, keys or daemon output. Preserve keyboard focus, the four-bar mark and the existing light and dark themes. Verify at 320, 390 and 1440 px before wiring the page. Repeat deploy, independent read, rollback, drift and crash cases against disposable infrastructure.
