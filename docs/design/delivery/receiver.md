# Deployment receiver wizard

[Connection plans](connections.md) · [Runtime model](runtimes.md)

Follow [Portainer's open-source project](https://github.com/portainer/portainer) and its [environment selector](https://docs.portainer.io/admin/environments/add) for choosing a destination before driver details. Follow [Compose merge ordering](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/), [NGINX upstream weights](https://nginx.org/en/docs/http/ngx_http_upstream_module.html), [Traefik service routing](https://doc.traefik.io/traefik/reference/routing-configuration/http/load-balancing/service/) and [browser digest requirements](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/digest).

## Interaction

Place one entry above the delivery catalog. A single dialog keeps fixed actions, step heading and a scrollable body. Use the existing compact type, subdued dividers, keyboard focus rings and theme colors. Show a grouped grid for containers, processes, gateways and Kubernetes. The second step takes environment, business owner, CI package, workspace and receiver origins, independent health URL, production flag and an optional CI connection. The third step only asks for the selected driver. The final summary shows environment and resource IDs, check targets, policy digest or deployment UID, secret mounting roles, config download and explicit addition. Preserve entries on back, separate driver-specific inputs and show validation failures before submission. The form never triggers deployment.

A gateway maps each named pool to a fixed host and port in a local file. Display a live bar and numeric total. Weight zero reserves a standby pool. One to eight active pools share 100 positive integer points. Export only their names and weights in the separate release artifact. Editing a route creates a candidate. Releasing still needs CI, checks and authorization.

## Boundaries and acceptance

Generate config.json locally with the same schemas and normalized fingerprint input as the receiver CLI. An operator may paste a checksum or hash a local base file in a secure context. File bytes, private directories and pool addresses never enter connection plans, web requests or storage. Expose the public scope, repository or route, identity, service endpoints and digest to administrators. Keep Kubernetes read and write credentials distinct. Constrain environment and generated resource IDs, avoid overwriting existing resources, and add all related draft entries together. Host validation is authoritative.

Validate the prototype at narrow and wide sizes with light and dark palettes, invalid input, keyboard navigation, retry, downloads and duplicate rejection. In integration tests compare generated profiles to the actual receiver and configuration loader, intercept requests to detect private fields, and verify route weights, inaccessible controls and error recovery.
