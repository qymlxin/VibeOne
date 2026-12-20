# Publish a VibeOne host over HTTPS

[简体中文](host-proxy.zh-CN.md) · [Installation](install.md) · [Deployment planner](installer.md) · [Operations](operations.md)

Use this profile for one private VibeOne workspace behind a dedicated NGINX or Traefik listener on the same Linux host. The proxy receives TLS on 443 and forwards HTTP over IPv4 loopback. Choose one proxy. Keep existing shared gateways, project traffic policies and cluster ingress separate. Never publish the demo.

## 1. Match the site and the service

In the host installation plan, use a lowercase instance name such as `shop`, the real DNS name in place of `desk.corp.test` and a free backend port such as `4318`. The instance starts with a letter and has at most 24 lowercase letters, digits and internal hyphens. Use a bare, lowercase, fully qualified domain with no scheme, wildcard, port, trailing dot or path. The local port range is 1024–65535. Download the reviewed proxy file. No certificate, credential or site data needs to be sent to a setup service.

For a host process managed by systemd or PM2, verify these settings in its protected environment. Restart it through the installed service manager if they changed. In Compose the host port maps to the container through a loopback-only published port. Keep the existing container bind settings.

```dotenv
VIBEONE_BIND=127.0.0.1
VIBEONE_PORT=4318
VIBEONE_ORIGIN=https://desk.corp.test
```

Keep the backend port private. Expose 443 only to authorized networks. Confirm the DNS records reach this listener before cutover. The NGINX example listens on IPv4. Publish an IPv6 record only after checking that path end to end. Leave port 80 closed. The profile assumes a direct connection from the client. A local forwarding tunnel or a proxy that rewrites the client address can defeat the loopback probe restriction.

## 2. Stage one complete profile

Use an enterprise-managed, site-specific certificate with the public hostname in its subject alternative names. Place the leaf certificate followed by its intermediates in `/etc/vibeone/tls/shop/fullchain.pem` and the matching private key in `/etc/vibeone/tls/shop/privkey.pem`. Substitute the reviewed instance for `shop`. Grant read access to the proxy identity only where needed. For example, use a root-owned `0750` directory and `0640` files with a group restricted to that service. The application account, download and support bundle must never receive the key. Keep the trusted CA on approved clients.

Use the following paths on a dedicated installation. Keep a protected copy of the previous known-good configuration outside any watched or included directory. Do not overwrite a shared main configuration. Ensure only the administrator can change the site files and that no other directories, environment flags or command-line options add providers, request logging, tracing, caching or trusted forwarders.

| Proxy | Installed main file | Generated site file |
| --- | --- | --- |
| NGINX | [nginx.conf](../../deploy/examples/host/nginx.conf) at `/etc/nginx/nginx.conf` | `/etc/nginx/vibeone/shop.nginx.conf` |
| Traefik | [traefik.yml](../../deploy/examples/host/traefik.yml) at `/etc/traefik/traefik.yml` | `/etc/traefik/vibeone/shop.traefik.yml` |

**NGINX** loads a server include. Confirm the directory contains the reviewed file. An empty wildcard include can pass a syntax check while serving no site. Run the following with access to both certificate files. Only after success, start or reload the dedicated service through its supervisor.

```sh
nginx -t -c /etc/nginx/nginx.conf
```

**Traefik** reads the static file via `--configFile=/etc/traefik/traefik.yml`. Its file provider watches the directory `vibeone/` under `/etc/traefik/`. Keep only one generated site there because it owns the default strict TLS policy. Stage outside that directory on the same filesystem and rename the finished file into place. Start the dedicated service or restart it after static changes. Traefik 3.8.3 requires a live route check. A running process alone cannot verify certificate loading, router activation or the selected backend.

## 3. Verify before sending users to the site

On the proxy host, replace the example domain in all commands. These checks retain the real HTTPS name for certificate verification while connecting to loopback. Use the system trust store or an approved CA bundle. Never disable certificate verification. Do not follow redirects. The generated Traefik command also applies to NGINX after activation.

```sh
curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' --resolve desk.corp.test:443:127.0.0.1 --write-out ' (HTTP %{response_code})\n' https://desk.corp.test/readyz
```

Require exactly `{"status":"ready"} (HTTP 200)`. The readiness endpoint tests database access and bypasses the application's normal Host check. Also require HTTP 200 on all three paths below, then open the actual site and verify its workspace identity.

```sh
for path in / /api/session /THIRD_PARTY_NOTICES.json; do
  curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' \
    --resolve desk.corp.test:443:127.0.0.1 --output /dev/null \
    --write-out 'HTTP %{response_code}\n' "https://desk.corp.test$path"
done
```

If upgrading an older NGINX profile, regenerate and review the server include after updating VibeOne. An older include can reject requests that carry an explicit HTTPS default port. Validate, reload and require HTTP 200 from the check below. Prometheus clients can send this form of Host. Traefik needs the updated application and the existing Host-preserving service. Keep the configured domain bare and the browser origin exactly `https://desk.corp.test`. Other ports remain outside that origin.

```sh
curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' \
  --resolve desk.corp.test:443:127.0.0.1 --header 'Host: desk.corp.test:443' \
  --output /dev/null --write-out 'HTTP %{response_code}\n' https://desk.corp.test/api/session
```

From an authorized client on another machine, check DNS and the sign-in page. Without credentials, `/api/session` must return a null user. Sign in with a test account and verify the intended project. The secure cookie should carry `Secure`, `HttpOnly` and `SameSite=Strict`. Reopen a separate anonymous session and check that no project data remains. Do not copy cookies, keys or callback URLs into tickets or command history.

From that same external client, every probe below must be denied even with a spoofed forwarding header. Expect 403 or 404, or 400 for a rejected encoding. Any 2xx, redirect or upstream health response blocks publication. Do not use a local tunnel for this test.

```sh
for path in /readyz /healthz /api/../readyz /%72eadyz; do
  curl --disable --silent --show-error --max-time 10 --noproxy '*' --path-as-is \
    --header 'X-Forwarded-For: 127.0.0.1' --output /dev/null \
    --write-out 'HTTP %{response_code}\n' "https://desk.corp.test$path"
done
```

## 4. Operate and recover

- Serve `/`, `/index.html`, `/assets/`, `/THIRD_PARTY_NOTICES.json` and `/api/` at the site root. Configure the identity provider's OpenID Connect redirect as `https://desk.corp.test/api/oidc/callback`. Keep the raw query, payload, authorization, cookies, signatures and browser Origin intact. The application enforces its own membership and same-origin checks. A 403 or 421 merits a check of the exact public hostname, origin and browser URL. A 413 means the 512 KiB ceiling or a stricter application limit was exceeded.

- The profiles set `Cache-Control: no-store` on proxied content, including static assets, disable access logging and discard proxy diagnostics. Use controlled service status checks and VibeOne audit records. Monitor certificate expiry independently. Avoid payload capture or debug logging with real requests. Anonymous traffic may share the backend's loopback rate limit. Keep forwarding headers untrusted.

- On 502, check the service manager and local backend port. On 503 from `/readyz`, investigate database access. Keep the backend private while troubleshooting. For rotation, stage a matching certificate and key, revalidate and reload NGINX or restart Traefik, then verify the served certificate and repeat the checks. File watching may miss updates outside the dynamic directory.

- If verification fails, keep traffic off the new listener. Restore the last reviewed configuration, a still-valid certificate pair and the matching service origin and port. Validate and reactivate via the same manager. Repeat the local and external checks before restoring traffic. Leave the application database and project deployment plans untouched.

## Reproduce the isolated acceptance test

From a source checkout with server dependencies installed, use Node.js 22.18+, OpenSSL, NGINX and Traefik on a disposable Linux host. Put the binaries on `PATH` and run as an unprivileged user. The test uses temporary certificates and files, high loopback ports, an in-memory VibeOne server and a second loopback source address (`127.0.0.2`). It does not contact an identity provider, GitHub or a customer installation.

```sh
VIBEONE_HOST_PROXY_LAB=loopback node --experimental-strip-types --test tests/host-proxy.test.ts
```

On Debian 13, all six tests passed with NGINX 1.26.3 and Traefik 3.8.3. Four contract checks and two real proxy runs covered login, bearer and session cookies, an invalid OpenID Connect flow with preserved query and safe redirect, valid and tampered signatures, 524288 and 524289 byte messages, spoofed and normalized probe paths and private log markers. A separate port 443 exercise combined each proxy with both systemd 257 and PM2 7.1.4. All four combinations passed authentication, Host and Origin checks, private responses, readiness, an actual `SHOP-1` record and the notices file. Both proxies returned 502 during upstream downtime and recovered. Customers must still verify their own DNS, certificate trust, sign-in provider and firewall.
