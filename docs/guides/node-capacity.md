# Monitor Linux memory and a writable volume

[简体中文](node-capacity.zh-CN.md) · [Design](../design/delivery/node-capacity.md) · [Connections](connections.md) · [Operations](operations.md)

A writable data volume needs both spare blocks and free inodes, the metadata entries used when creating files. Register one `node` resource per authorized Linux mount. The service reads metrics only. It never runs `df`, opens the mount or creates a file. A writable mount flag alone cannot verify application permissions, quotas, actual writes or the identity of a replacement disk. Keep the independent [HTTP business check](business-checks.md) for production.

## 1. Select the source

Enable `meminfo` and `filesystem` in [Node Exporter](https://github.com/prometheus/node_exporter). Use an endpoint for one host. A shared load balancer or a federated metrics feed can silently change the machine under observation. For a containerized exporter, verify the host root mapping and `--path.rootfs` with the infrastructure team. Confirm the exact `mountpoint` label. A data directory on `/` is covered by `/` unless it has its own mount.

Use HTTPS with a trusted certificate or HTTP on the workspace’s own loopback interface. A workspace container has its own loopback address. Restrict inbound access to the monitoring network. Use a dedicated read-only Bearer token only when the endpoint or its reverse proxy supports it. [Exporter Toolkit](https://github.com/prometheus/exporter-toolkit/blob/master/docs/web-configuration.md) also supports Basic authentication. This reader has no Basic mode. Never put a credential in the URL. Disable response caching and keep both clocks synchronized.

## 2. Choose the scope and thresholds

In **集成与插件 → 配置接入 → 基础设施 → Node Exporter**, enter the resource ID, name, environment, owner and fixed metrics URL. Select **同时检查一个可写挂载点**. Specify `/` or an absolute mount path of up to 256 characters. Segments may contain letters, numbers, combining marks, `.`, `_`, `+` and `-`. No wildcards, spaces, dot segments, trailing slash or repeated separators. A query string, fragment, redirect or encoded path is invalid.

Each minimum is an integer from 1 through 100. The defaults are 5% available memory, 10% available disk and 10% free inodes. A value exactly at the minimum passes. The reader rounds down for display. For disk space it uses `node_filesystem_avail_bytes` to exclude blocks reserved for privileged writers. The equivalent direct resource in `projects[].resources` is shown below. `bearer` refers to a credential file. Omit it only for an authorized endpoint that does not require it.

```json
{
  "id": "orders-volume",
  "type": "node",
  "name": "Orders root volume",
  "environment": "stage",
  "owner": "Platform",
  "url": "https://node.example/metrics",
  "bearer": "ORDERS_HOST_READ",
  "capacity": {
    "mountpoint": "/",
    "minMemoryPercent": 5,
    "minSpacePercent": 10,
    "minInodesPercent": 10
  }
}
```

Old `node` resources without `capacity` and older reviewed plans keep their memory-only 5% rule. Replace the same ID to enroll a volume. Re-enter the endpoint, mount and desired minima and review credentials. A combined resource starts replacement with its scope selected. Explicitly clear the checkbox to return to memory only. A replacement file that omits the choice for an active combined resource is rejected.

## 3. Review, activate and roll back

To rehearse with synthetic data, select **为新项目配置** and enter `HOST`. Import the [example](../../deploy/examples/node-capacity.connections.json) and review five additions. These include an HTTP business check, root volume, recurring check, resource dependency and a manual practice environment. Review on a disposable host with dependencies installed and a new private directory.

```sh
D=.vibeone/host-review
F=deploy/examples/node-capacity.connections.json
npm run -s instance:init -- --project HOST --dir "$D" --name Host --owner Ops
npm run -s connections -- plan --dir "$D" --from "$F"
```

Expect two destinations, one missing operator credential and no issues. Replace example addresses before real use. Keep the downloaded plan, host output, configuration and activation history private. They can contain the authorized path and destination. Review `previousDestinations`, `destinations` and `policies` including the exact mount, minima and resource revision. Use the private credential file named by `missing`. Follow [offline activation and rollback](connections.md) for the actual instance, including backup, service stop, fresh review, approval, restart and `/readyz`. Rollback restores connection configuration. It leaves disks and deployed workloads untouched.

## 4. Interpret a result

Open **资源目录**, filter **Node Exporter** and select **立即检查**. Administrators, operators, reviewers and developers can run it. Viewers can inspect history. The equivalent authenticated `POST /api/projects/HOST/probes/orders-volume` takes no query parameters or override fields.

| State | Meaning | Next action |
| --- | --- | --- |
| Healthy | Both collectors succeeded. One writable mount met all three minima. | Confirm the separate business response. |
| Unhealthy | A reading is below its minimum or the mount is read-only. | Check growth, quota, inode use and filesystem state with the host owner. |
| Unknown | The target is missing or ambiguous, the device or collector failed, the server could not verify freshness or the response was incomplete. | Check exporter access, mount labels, device errors, supported counters and clocks. |
| Expired | The last manual success is older than ten minutes. | Run it again before acceptance. |

The combined check requests [Prometheus text 0.0.4](https://prometheus.io/docs/instrumenting/exposition_formats/) with a seven-second deadline and a 4 MiB decoded limit. The response must be complete HTTP 200, have a valid `Date` within 30 seconds and no positive `Age`. Explicit millisecond timestamps must also be within 30 seconds. Limits include 65,536 lines and 16,384 characters per inspected metric. A proxy that fabricates a fresh Date can conceal stale data. Use a trusted direct source.

Check `node_scrape_collector_success` for `meminfo` and `filesystem`, `node_memory_MemAvailable_bytes` and `node_memory_MemTotal_bytes`. For the exact mount, require matching `device` and `fstype` labels on `node_filesystem_size_bytes`, `node_filesystem_avail_bytes`, `node_filesystem_files`, `node_filesystem_files_free`, `node_filesystem_readonly` and `node_filesystem_device_error`. The optional `device_error` label must be empty. Missing or duplicate gauges, zero totals, unsafe integers above 9,007,199,254,740,991 and inconsistent labels are unknown. Filesystems without inode totals cannot meet this combined policy.

## 5. Monitor, observe and rehearse

Add **定时巡检** with the same resource ID. The example samples every minute and opens one incident after three consecutive unhealthy or unknown results. Two healthy readings resolve it. Scheduled readings never qualify as manual observation. Add the resource ID to the environment checks to require it during release observation. A fresh manual success must follow the deployment receipt and any incident recovery and match the current attempt, resource definition and policy. Changing the target or threshold invalidates previous readings.

The delivery snapshot includes the resource revision, three integer percentage minima, observed `memoryBp`, `spaceBp` and `inodesBp` values in basis points and `writable: true`. Divide basis points by 100 for the displayed percentage. Probe summaries, events and delivery evidence omit device names, mount paths, endpoint details and raw metrics. Avoid putting these details in the visible resource name.

On a disposable Linux host with `prometheus-node-exporter` 1.9 on PATH, a writable root with all three readings between 1% and 100% and server dependencies installed, run the following. Omit the last argument when the executable is named `node_exporter`.

```sh
node --experimental-strip-types scripts/node-capacity-lab.ts prometheus-node-exporter
```

The exercise starts two disposable loopback exporters, checks the root mount only and stops both. It raises thresholds to trigger failures without consuming storage or changing mount options. Five groups passed on isolated Debian 13 ARM64 with Node 22.22.0 and `prometheus-node-exporter` 1.9.0. The [verification record](../design/delivery/node-capacity.md) separates Linux measurements from synthetic edge cases.
