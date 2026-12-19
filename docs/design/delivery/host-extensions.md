# Additional process and gateway managers

Extend [host deployments](runtimes.md) using the documented [Supervisor controller](https://supervisord.org/running.html#supervisorctl-actions), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [Caddy commands](https://caddyserver.com/docs/command-line), [HAProxy configuration](https://docs.haproxy.org/3.0/configuration.html) and [master-worker reload](https://docs.haproxy.org/3.0/management.html) interfaces. Upstream projects [Supervisor](https://github.com/Supervisor/supervisor), [Caddy](https://github.com/caddyserver/caddy) and [HAProxy](https://github.com/haproxy/haproxy) own their service lifecycles.

1. Supervisor runs a single preconfigured program over a private Unix socket in the release directory. Checksum the client file before inspection and restart. Match the exact program name, RUNNING and PID. Replace the release link atomically, restart only that program, and verify the release marker. Reject group selectors or implicit config discovery.

2. Caddy and HAProxy run dedicated HTTP listeners behind an existing TLS ingress. Generate the entire route file from the pinned profile and signed revision. Match exact host and path prefix, deny all other requests, use weighted routing and replace the release header. Caddy uses its private Unix admin socket and a binary with weighted round robin. Reduce weights by the common divisor. HAProxy uses master-worker mode and a preinstalled user service with a reload action. Only one receiver owns each configuration.

3. Run native validation before reload. Restore the exact previous file if validation fails. After dispatch, require both local version health and a separate business probe. Keep uncertainty and drift visible. Validate positive and negative cases, actual traffic proportions, duplicate suppression and rollback in a disposable Linux machine. Do not expose user-specified commands or accept raw configuration from events.

## Interface

Add Supervisor under Processes, and Caddy and HAProxy under Gateways in the receiver wizard and the runtime selector. Retain the four-step order. Show only relevant paths, checksum or upstream fields, explain the private socket or user service, and keep the traffic sum and confirmation visible. Reuse the release comparison panel with precise action labels for preview and rollback. Verify keyboard access, status, failure, retry, empty data, long paths, both themes and widths down to 320 pixels before promoting.

Before returning an approvable candidate or writing a route, check for Caddy's exact weighted round-robin module and the HAProxy unit's reload capability. Test an unavailable capability, invalid native syntax and configuration drift. Keep offline file generation independent of installed executables.

The Linux lab showed NGINX looking for an index file outside the permitted prefix. Generate an explicit 404 fallback for each non-root prefix. A root route already handles every path. Exercise a real file in the lab document root and confirm 404 responses even when the file exists. Older generated routes with a non-root prefix must be re-rendered before switching versions.

Keep every engine name visible and searchable in the host card in the connection catalog. Wrap the description within the card and preserve the add button at 320 pixels.
