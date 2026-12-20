# Keep multi-path gateway verification inside its time budget

## Reproduction and references

At `07ae62e`, a local Traefik-style listener and eight loopback HTTP upstreams each waited 1.2 seconds per response. Verifying two different distributions over the same eight prefixes and peers sent 200 requests. Only 72 distinct checks were needed. The 16-request peak was reasonable, but 13 sequential batches took 15,696 ms in `inspectHost`, past the workspace's 15,000 ms deadline. The cause is repeated live and rollback inspection followed by a separate candidate pass.

[Prometheus blackbox_exporter](https://github.com/prometheus/blackbox_exporter/blob/master/prober/handler.go) keeps a probe deadline inside the caller's timeout. [p-limit](https://github.com/sindresorhus/p-limit) bounds concurrent work without waiting for an entire batch. Use [Node HTTP request cancellation](https://nodejs.org/api/http.html#httprequestoptions-callback), [response close](https://nodejs.org/api/http.html#event-close_2) and [AbortSignal.any](https://nodejs.org/api/globals.html#static-method-abortsignalanysignals) to combine timeouts, connection loss and shutdown. Keep the existing dependencies.

## Bound one verification

Validate the existing allowlist, generated file, staged OCI bundles and local manager capability. Verify the live listener once per prefix with its exact Host, expected release digest and route marker. Keep that check separate from direct upstream reads, even if the listener and a peer share an address. Merge direct GETs only when path, host header, allowed pool, destination, port and expected response agree. The request set belongs to a single verification. Never reuse a sample across visits, versions, dispatch or post-change observation.

Keep up to 16 active HTTP requests per receiver driver and recycle each slot as soon as it finishes. Bound every request to 2.5 seconds. An eight-path change with disjoint sets needs at most eight live checks plus 64 current and 64 candidate checks. Nine full waves take at most 22.5 seconds of peer waiting under an idle receiver. Reserve 25 seconds total on the receiver and 27 seconds in the workspace for gateway candidate verification. The ordinary gateway read gets 14 seconds inside the existing 15-second workspace limit. Other runtimes keep their original limit and the compact status payload stays under 16 KiB.

Recheck the bound files and staged route identities before returning results. Preserve independent pre-dispatch and immediately pre-write checks. An unhealthy live route must still be eligible for a separately authorized rollback. A failure stops scheduling, cancels outstanding probes and releases capacity. Timeouts cannot grant approval. Suppress raw errors, peer addresses, credentials and bodies. Keep signed actions, target fingerprints and the successful status JSON unchanged.

## Release form and tests

Retain the existing release dialog, version comparison and digest disclosure. In the gateway verification row, explain the scope and request limit in the live status region. Keep keyboard focus while waiting and ignore duplicate activation. Disable submission until the current check succeeds. On timeout explain the upstream response limit and proxy wait settings. Offer retry in place, restore the checked path count and ten-minute validity on success, and clear old evidence on target changes. Keep the empty-build prompt and other runtime copy.

Before editing the application, inspect the independent prototype at desktop and 320 px in both themes using the keyboard. Verify overlapping and disjoint slow HTTP peers, one stalled request, bad markers, concurrent readers, changed files, client disconnect and shutdown. Exercise browser failure, retry and submission controls. Re-run single and multi-path deployment and rollback on isolated Linux gateways.
