# Certificate and DNS checks for gateway releases

## One configured domain per resource

A successful configuration reload can leave a public gateway unreachable. Add two read-only resources to the existing inventory. They answer separate questions. Does Transport Layer Security (TLS) still authenticate the gateway with enough time for renewal? Does the Domain Name System (DNS) still return the approved record set? Require an independent business check alongside any managed runtime. A matching name and valid certificate cannot confirm a working route.

Take the separation of certificate lifetime and [DNS answer validation](https://github.com/prometheus/blackbox_exporter/blob/master/prober/dns.go) from [Prometheus blackbox_exporter](https://github.com/prometheus/blackbox_exporter/blob/master/CONFIGURATION.md), and the per-monitor record choice from [Uptime Kuma](https://github.com/louislam/uptime-kuma/blob/master/server/model/monitor.js). Reuse project roles, the local activation review and the existing incident thresholds. Neither a check request nor an AI suggestion may choose a destination.

Accept a complete ASCII DNS name with at least two labels. Canonicalize case and a single final dot. Exclude IP literals, numeric shortcuts, wildcards, protocols, ports, paths, alternate identities, resolver addresses, commands and credentials. Require the operator to inspect the destination and policy before offline activation in the intended project and environment. Network administrators constrain outbound traffic and DNS trust. A syntactically valid domain can resolve to private addresses, by design, for internal services.

## What a reading establishes

- `tls` uses [Node TLS](https://nodejs.org/docs/latest-v22.x/api/tls.html) for one handshake on 443 with the same DNS name for Server Name Indication and identity verification. Use TLS 1.2 or newer, require verification with Node default and system roots, send no application payload, and close on every outcome. Compare the earliest available end date for the verified leaf and any linked intermediate [X.509 certificates](https://nodejs.org/docs/latest-v22.x/api/crypto.html#class-x509certificate) with the current clock. Exclude a self-signed issuer root. Require at least `minDays` (1–365, default 30) complete 24-hour periods. Record conservative whole days, UTC expiry and the policy. An invalid identity, trust failure, expired or premature certificate or insufficient margin is unhealthy.

- `dns` queries one `record` through an isolated [Node resolver](https://nodejs.org/api/dns.html#class-dnsresolver) using the host's configured DNS servers. Compare the exact unordered answer set with `expected`. Allow 1–16 distinct IPv4 (`A`) or IPv6 (`AAAA`) addresses or [one canonical alias target](https://datatracker.ietf.org/doc/html/rfc2181#section-10.1) (`CNAME`). Normalize answers, ignore duplicates and order, reject duplicate configured values. A missing name, absent record, extra answer or omitted answer is unhealthy. Record type, counts and differences only. Matching a DNS record does not verify the destination service.

- Stop after five seconds. Transport failures, timeouts, resolver failures and unreadable metadata are unknown. Retain a bounded reason without addresses, certificate bodies, raw answers or raw errors. Scheduled samples feed only the existing warning, incident and recovery policy. A release requires fresh healthy manual evidence for its attempt and exact resource revision, after the receipt and any incident recovery. Changes to a hostname, record set or threshold invalidate old readings.

## Interaction and acceptance

In **接入配置 → 基础设施** add two searchable cards with a certificate and a globe icon. Keep existing spacing, dialog, neutral borders and keyboard focus. Start with resource identity and ownership, then show the authorized domain and either days or record type and expected values. Indicate trust, port or resolver constraints without any secret field. Preserve input on validation errors. Retain review wait, retry and no-credential states. Use the same resource labels for filters, empty states, latest manual sample, scheduled trend, dependency map and release evidence. Validate the separate prototype in Chrome by keyboard, light and dark themes, desktop and 320 px before implementing.

Use isolated local TLS servers with a temporary certificate authority and a loopback DNS responder. Test identity, trust, lifetime boundaries, answer drift, negative responses and cancellation on real protocol exchanges. Verify rejection of unbound inputs, incident recovery, failed and stale evidence, review output and an offline plan round trip. No production targets participate.

## Retaining verifiable release observations

A healthy TLS observation close to the renewal boundary can become unsafe before the ordinary ten-minute release window expires. Borrow the separate [certificate expiry](https://github.com/prometheus/blackbox_exporter/blob/master/prober/tls.go) and [answer count](https://github.com/prometheus/blackbox_exporter/blob/master/prober/dns.go) signals from blackbox_exporter. At promotion or closure re-evaluate the exact threshold against the server clock. Require a fresh check if the remaining margin has fallen below policy, any expected binding is missing, or the reading predates a related incident recovery.

Extend the existing delivery snapshot allowlist with optional structured domain evidence. Include the SHA-256 digest of the exact resource revision. For a trusted TLS result include the expiry timestamp, remaining complete days at check time and minimum days. For an exact DNS match include the record kind and matched count. Keep all names, addresses, raw messages and certificate bodies outside the exported snapshot. Non-domain and existing snapshots retain their layout and integrity checks. Scheduled samples remain in the monitor history only.

## Operator handoff

Keep the manual probe endpoint fixed to its project and resource ID. Reject domain override fields in a request body or query before any network access. A downloadable example plan for an empty project must pair an independent HTTP endpoint with two domain checks, two editable schedules and a non-production environment. Verify the exact local plan before applying it and keep it private.

When the recorded certificate has fallen below the renewal threshold, the existing **交付前还需处理** panel should state the required days and advise renewal and a new check. Keep the completion button disabled. Show the rounded margin and matched DNS count beside the HTTP result in the existing final evidence list. Reuse its wrapping, spacing, success icons and focus states. Verify the transition from insufficient margin to renewed results in the environment prototype at desktop and narrow widths in both themes.
