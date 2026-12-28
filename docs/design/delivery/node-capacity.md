# Linux capacity checks for one mount

A node can answer HTTP and have spare memory while a full data volume stops new orders. An operator can add a single Linux mount to the existing `node` resource and bring the same read into monitoring and release observation. An inode is the filesystem entry that stores file metadata. The supply of inodes can run out while free bytes remain.

## References and decisions

- Follow the [Node Exporter guide](https://prometheus.io/docs/guides/node-exporter/) and the [collector implementation](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/collector.go). Use direct metrics over a fixed connection. Require both `meminfo` and `filesystem` collector successes for the combined check.

- The [Linux collector](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/filesystem_linux.go) uses [statfs](https://man7.org/linux/man-pages/man2/statfs.2.html). Use `avail_bytes` to exclude space reserved for privileged writers. Follow the [node mixin](https://github.com/prometheus/node_exporter/blob/master/docs/node-mixin/alerts/alerts.libsonnet) for available bytes over size and free inodes over total. This check is for a writable volume, so read-only is unhealthy.

- The [Prometheus text format](https://prometheus.io/docs/instrumenting/exposition_formats/) defines escaping, millisecond timestamps and unique series. Accept the [three filesystem labels](https://github.com/prometheus/node_exporter/blob/v1.5.0/collector/filesystem_common.go) and the [additional device error label](https://github.com/prometheus/node_exporter/blob/v1.9.1/collector/filesystem_common.go). Never mix series from different mounts or devices.

## Contract and failure modes

1. Leave the existing 5% memory rule and reviewed plan shape in place when `capacity` is absent. To enroll a mount, supply `capacity.mountpoint`, `minMemoryPercent`, `minSpacePercent` and `minInodesPercent`. Require integer minima from 1 to 100. Allow `/` or an absolute path with literal segments, at most 256 characters. Reject dot segments, patterns, control characters, duplicate separators, queries and fragments. One additional resource per additional mount. The path is only a label comparison. No host filesystem access, discovery, agents, commands or new credentials.

2. Use the configured HTTPS or loopback URL and optional host bearer reference. Reject request overrides and redirects. Perform one GET for Prometheus text 0.0.4 with cache bypass, a seven-second deadline and a 4 MiB decoded limit. For combined checks require a complete HTTP 200 with a Date within 30 seconds, no positive Age and fresh timestamps when supplied. Ignore unrelated metrics. Require one sample per selected gauge with the exact same filesystem labels. Bound parsing and accept only nonnegative safe integer byte and inode counters with plausible totals.

3. Missing or failed collectors, missing or ambiguous mounts, device errors, malformed values, zero totals, stale or partial results yield unknown with a short reason. A complete read below any minimum or on a read-only mount is unhealthy. Equality passes. Compare exact integer ratios and round down to basis points, each equal to 0.01 percentage points. No probe, event, incident or evidence output includes the URL, path, device, upstream text or credentials. The operator must protect the plan and host config, which contain the target.

4. Reuse [monitoring](monitor.md) for consecutive failures and recovery. Monitoring never grants release evidence. Require a fresh manual success for the current attempt, resource revision and all three configured minima. A combined check adds an allowlisted proof of writable state, observed basis points and minima to the delivery snapshot covered by the existing integrity digest. Keep independent production HTTP acceptance mandatory. Changing the target or minima invalidates current readings.

## Interface and validation before implementation

In Connections → Infrastructure, keep the Node Exporter card and existing resource fields. Place a scope selector below the metrics URL. Default to memory only. Selecting memory and a mount reveals a required literal mount and three minima with visible units, initially 5, 10 and 10. Avoid guessing a mount. Keep the footer actions visible as fields scroll. Focus validation errors, preserve values on retry and strip hidden fields when switching back. Include the scope in the installed label.

Use the established resource row and badges. Show scope, unchecked, checking, healthy, low, read-only, expired and unknown states. Show explicit percentages and limits in the existing result and history area. Keep scheduling separate. Exercise the standalone study with keyboard, Escape focus return, retry, both themes and widths 1440, 1280, 390 and 320 px. Inspect desktop and narrow screenshots before writing the feature. Then verify plans, strict protocol fixtures, manual and scheduled checks, release evidence and an isolated Linux exporter.

## Isolated protocol validation

The `a3b586c` archive ran on disposable Debian 13 ARM64 using Node 22.22.0, the server production dependencies and Debian `prometheus-node-exporter` 1.9.0. The writable root reported 51.77% available memory, 19.04% available space and 73.96% free inodes. All five groups passed. Separate 100% minima made each resource unhealthy without consuming space. Missing mount, disabled filesystem collector and stopped process were unknown. The memory-only check worked, scheduled reads created no manual evidence and output stayed redacted. Read-only state, stale dates, malformed responses and recovery were covered separately with loopback fixtures.
