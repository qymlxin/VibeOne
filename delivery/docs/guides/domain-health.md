# Monitor a gateway certificate and DNS records

[简体中文](domain-health.zh-CN.md) · [Connections](connections.md) · [Operations](operations.md) · [Traffic policy](gateway-routes.md) · [Design](../design/delivery/domain-health.md)

Check the user-facing name from the workspace host. The TLS (Transport Layer Security) resource checks identity, trust and renewal time. The DNS (Domain Name System) resource compares the current records with an approved set. Keep an independent HTTP business check. Even a verified certificate and exact addresses cannot establish the health of a route or all its backends.

## 1. Try an offline review

Import [the example plan](../../deploy/examples/domain-health.connections.json) from **集成与插件 → 配置接入 → 为新项目配置** using code `EDGE`. Select **导入方案**, then **核对方案**. The seven additions are one HTTP endpoint, TLS and DNS, two schedules, one dependency relationship and one manual rehearsal environment. No service credentials are required. The preview does not contact the gateway.

With dependencies installed, run the following in the delivery module root (`delivery/`) using a **new** directory. This creates a private instance with an owner credential and reviews the example locally. Review should show three destinations, no missing credentials and no issues. Stop here for a dry run. Replace the reserved names and addresses in the plan before any operational use.

```sh
D=.vibeone/edge-review
F=deploy/examples/domain-health.connections.json
npm run -s instance:init -- --project EDGE --dir "$D" --name Gateway --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

## 2. Bind real checks

As administrator of an existing project, select **基础设施 → TLS 证书** and **DNS 记录**. Give each check a stable resource ID, display name, owner, environment and authorized hostname. Use one complete ASCII DNS name with at least two labels and a final label starting with a letter. Use the ASCII representation for internationalized names. Case and one trailing dot are normalized. Omit schemes, ports, paths, IP literals and wildcards. No private key, custom resolver, shell command or identity override is accepted.

| Check | Input and decision |
| --- | --- |
| `tls` | Set `minDays` to 1–365, default 30. One TLS 1.2+ handshake on port 443 requires a matching trusted certificate. Use the earliest expiry on the verified leaf and available intermediate certificates. A self-signed issuer root is excluded. The comparison counts complete 24-hour periods, with equality accepted. No HTTP payload is sent. |
| `dns` | Choose `record` as `A`, `AAAA` or `CNAME`. Enter one expected value per line or use commas. Supply 1–16 distinct IPv4 or IPv6 addresses of the selected type, or one alias target different from the query name. Order and duplicate responses are ignored. Normalized IPv6 equivalents match. Every extra or missing value fails the check. |

In an existing project file, the equivalent entries under `resources` use JSON arrays for `expected` and numbers for `minDays`. See the [full configuration](../../deploy/examples/project.json).

```json
[
  {"type":"tls","id":"orders-tls","name":"Gateway certificate","environment":"live","owner":"Operations","host":"orders.example","minDays":30},
  {"type":"dns","id":"orders-dns","name":"Gateway addresses","environment":"live","owner":"Operations","host":"orders.example","record":"A","expected":["192.0.2.10","192.0.2.11"]}
]
```

The workspace uses [Node TLS trust](https://nodejs.org/docs/latest-v22.x/api/tls.html#tlsgetcacertificatestype) plus system roots. For a private certificate authority, mount its approved public PEM file read-only, set `NODE_EXTRA_CA_CERTS` in the service environment and restart after changes. That setting affects the whole process. Keep server clocks synchronized. The TLS check samples one connection and does not attempt client certificate authentication or fetch revocation data.

DNS uses [Node's resolver](https://nodejs.org/api/dns.html#class-dnsresolver) with the workspace host or container's configured DNS servers. Check the view from that network, including caching and split DNS. Host file entries can affect the TLS connection independently. A changing subset of addresses from a CDN will fail exact matching. Where appropriate, bind a stable alias instead. Do not use a single location to assert worldwide propagation. Restrict egress and resolver access at the network boundary, as authorized internal domains can resolve to private addresses.

## 3. Activate and observe

1. Under **定时巡检** add a rule per resource by its exact ID. The example checks TLS hourly, opens after two failures, checks DNS every five minutes and opens after three failures. Two consecutive healthy samples recover each incident. Both unhealthy and unknown count toward opening the incident. Select **巡检详情** in the resource directory to review the last 24 readings, reason, recovery and maintenance controls.

2. To require these checks for promotion or closure, add their IDs to `environments[].checks` alongside the same environment's HTTP readiness resource. A managed runtime still requires an independent check. Schedules and dependency links alone do not add release checks. A replacement rewrites the whole environment, so confirm its existing checks, delivery settings and signing credentials before activation.

3. Follow the [activation and rollback procedure](connections.md). Review `destinations`, `previousDestinations` and `policies` on the host. Compare the expected addresses in the private plan with the approved DNS change. The CLI reports the expected count and digest. Restrict access to plans, activation history and host output. Configuration rollback only restores VibeOne settings. Renew certificates or reverse DNS changes in the authorized external system.

4. After activation use **资源目录 → 立即检查**. Operators, developers and reviewers can request the registered ID. A project administrator also has these permissions. A manual API request to `POST /api/projects/EDGE/probes/orders-tls` or `.../orders-dns` accepts an empty body or `{}` and no query options. There is no destination override.

## 4. Act on a result

| Result | Follow-up |
| --- | --- |
| Healthy | Confirm the renewal margin and UTC expiration or matched count. Also verify a business request. |
| Unhealthy | Renew a short-lived or expired certificate. Check the hostname, served chain and trusted issuer. For absent or changed records, reconcile the approved set with the DNS administrator before updating expectations. |
| Unknown | A five-second timeout, connection failure, resolver problem or unreadable reply has provided insufficient evidence. Check the workspace network, trust configuration and DNS service, then retry. |

A release requires healthy **manual** checks after the successful receipt and any related incident recovery. Confirm within ten minutes and before the certificate drops below policy. A new attempt, a changed binding or a later failed or unknown check requires renewed evidence. The exported `observations[].domain` retains the resource revision digest and either certificate lifetime details or a matched DNS count and record type. The probe never copies hostnames, raw answers, certificate bodies or provider messages into that proof. Keep user-defined resource IDs free of sensitive information.

## Isolated verification

In a development checkout with dependencies and OpenSSL on `PATH`, run the following. The tests generate temporary certificates, use loopback TLS and DNS responders, exercise failure, timeout and release recovery, and clean up their own files. OpenSSL is used only to generate test fixtures. The service uses Node APIs.

```sh
node --experimental-strip-types --test tests/domain-*.test.ts
```
