import type { NodeCapacity } from '../packages/contracts/node-capacity.ts'

export const policy: NodeCapacity = {
  mountpoint: '/private-volume',
  minMemoryPercent: 5,
  minSpacePercent: 10,
  minInodesPercent: 8,
}
export const privateNodeData =
  /private-volume|secret-disk|unrelated-value|private-error|\/metrics|private-token|node_filesystem_|node_memory_/
export const labels =
  'device="/dev/secret-disk",device_error="",fstype="ext4",mountpoint="/private-volume"'
const defaults = {
  meminfo: 1,
  filesystem: 1,
  total: '1.2e+06',
  available: 60000,
  readonly: 0,
  device_error: 0,
  size_bytes: '1e+06',
  avail_bytes: 100000,
  files: 10000,
  files_free: 800,
}
type Metric = keyof typeof defaults
type Patch = Partial<Record<Metric, string | number | null>>
export function metrics(patch: Patch = {}, tags = labels) {
  const samples = { ...defaults, ...patch }
  const rows = [
    '# HELP node_memory_MemTotal_bytes unrelated-value',
    'go_goroutines 10',
    'node_scrape_collector_success{collector="other"} 0',
    'node_filesystem_readonly{device="/dev/wrong",fstype="ext4",mountpoint="/private-volume-extra"} 1',
    'node_filesystem_free_bytes{' + tags + '} 999999',
  ]
  for (const key of Object.keys(samples) as Metric[]) {
    const value = samples[key]
    if (value === null) continue
    const metric =
      key === 'meminfo' || key === 'filesystem'
        ? 'node_scrape_collector_success{collector="' + key + '"}'
        : key === 'total'
          ? 'node_memory_MemTotal_bytes'
          : key === 'available'
            ? 'node_memory_MemAvailable_bytes'
            : 'node_filesystem_' + key + '{' + tags + '}'
    rows.push(metric + ' ' + value)
  }
  return rows.join('\n') + '\n'
}
