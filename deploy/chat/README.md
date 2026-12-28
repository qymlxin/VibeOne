# Chat Server with PostgreSQL and HTTPS

[简体中文](README.zh-CN.md) · [Host v1](../../docs/design/chat/host-v1.md) · [Server design](../../docs/design/chat/server-host.md) · [Execution node](../../docs/design/chat/execution-node.md)

## Deployment boundary

A [multi-stage Docker build](https://docs.docker.com/build/building/multi-stage/) uses the pinned Go, Rust and Node toolchains from [the distributed build](../cluster/Dockerfile). The final non-root image contains the Go chat Host, CA certificates and static React/WebAssembly files from `npm run build:chat`. Its App catalog starts empty. No model SDK, Node runtime, desktop shell, delivery service or provider key ships inside. Browsers and Electron connect to the same origin. An independent execution node can join later. Until then messages remain queued.

The isolated build admits the single [team preset file](../../packages/chat-presets/teams.json) used by the web client and CLI. Keep the rest of the repository excluded. Verify the built files over TLS starting at the HTML entry, following up to 32 distinct local JavaScript assets under `/assets/`. The workbench can load after login, so verify the preset identifiers and Rust WebAssembly across these files. Reject a missing asset or a mismatched module. Never follow arbitrary URLs, forward credentials to static files or log the rendered configuration.

The local Compose example binds only `127.0.0.1:8443`. NGINX terminates TLS and [preserves the incoming Host](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header) and Origin. There is no HTTP fallback or automatic retry of forwarded requests. Only the gateway publishes a port. Two Go replicas share one PostgreSQL 16 volume. Separate [internal networks](https://docs.docker.com/compose/how-tos/networking/) isolate the gateway from the database. The [database readiness check](https://docs.docker.com/compose/how-tos/startup-order/) gates Host startup. Each Host migrates under a database lock, using a dedicated schema-owning role with no cluster administration privileges. The Host rejects unexpected origins even on health checks.

## Local exercise

Use Docker Engine with Compose v2, OpenSSL with `-addext` support and a private directory outside the checkout. Run from the repository root. Pick a free unprivileged port. The helper creates a new directory and refuses to overwrite one.

```sh
base=$(mktemp -d)
trial="$base/chat"
sh deploy/chat/new-instance.sh "$trial" 8443
chat_compose() {
  docker compose --env-file "$trial/instance.env" -f deploy/chat/compose.yaml "$@"
}
chat_compose config --quiet
chat_compose build api
chat_compose up -d --no-build
curl --fail --cacert "$trial/tls/server.crt" https://127.0.0.1:8443/healthz
```

Wait for the gateway and both APIs before the health check. Use the exact IP and port. The generated short-lived certificate is for an isolated exercise. Use a certificate trusted by the client with the matching IP subject alternative name before connecting browsers or Electron. Keep the TLS private key, database passwords and personal keys private. Do not disable TLS validation. Never paste the rendered Compose configuration or the environment file into logs. Use an isolated shell without pre-existing `VO_CHAT_*` or Compose overrides.

The example [policy](project.json) refers to the generated `VO_CHAT_OWNER` and `VO_CHAT_VIEWER` credentials. The optional `VO_CHAT_NODE` is a machine key only. Supply that value as `CHAT_NODE` to a separate node for project `VO`. Keep provider keys there. For a different policy, set `VO_CHAT_POLICY` to an absolute JSON file and map its required environment keys explicitly in the API service. An optional `VO_CHAT_WEB` absolute directory and `-f deploy/chat/web.yaml` after the base Compose file mount a reviewed web build read-only. All replicas must use the same build and policy. Files must be readable by UID 65532. Treat App bundles as trusted same-origin code.

`chat_compose down` keeps data. Preserve the private directory and Compose project name to reconnect. The [PostgreSQL initialization script](https://github.com/docker-library/docs/blob/master/postgres/README.md) runs once per empty data directory. Replacing an environment file does not rotate stored database passwords. Back up first. Plan a maintenance window for schema or web bundle changes. Use managed certificates, secret injection, a private encrypted database connection and tested recovery before enterprise deployment.

## Disposable checks

- `python3 deploy/chat/verify.py --config` checks both Compose configurations without starting a daemon.
- `python3 deploy/chat/verify.py` builds a fresh image on a local Docker Engine, creates an isolated project, checks TLS, origins, scoped access, the empty catalog, durable writes and replay after restarting the services. The script removes only its own containers, volume, networks, image tag and temporary files.
- `python3 deploy/chat/verify.py --native` runs the same HTTPS and persistence checks with local binaries and a fresh Unix-socket PostgreSQL instance. Use Go, Rust with the wasm32-unknown-unknown target, Node 22.18+, NGINX 1.27.3+, OpenSSL and PostgreSQL 16 tools. Set `PG_BIN` if needed. This mode cannot verify image layers or container networking.
