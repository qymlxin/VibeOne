import assert from 'node:assert/strict'
import test from 'node:test'
import { nodeMetrics, nodeFreshMs } from '../apps/server/node-metrics.ts'
import { meetsCapacity } from '../packages/contracts/node-capacity.ts'
import { labels, metrics, policy, privateNodeData } from './node-capacity-fixture.ts'

function check(
  body: string,
  status: 'healthy' | 'unhealthy' | 'unknown',
  reason?: RegExp,
  now?: number,
) {
  const result = nodeMetrics(body, policy, now)
  assert.equal(result.status, status, result.summary)
  if (reason) assert.match(result.summary, reason)
  if (status === 'healthy') assert.ok(meetsCapacity(policy, result.capacity))
  else assert.equal(result.capacity, undefined)
  assert.doesNotMatch(JSON.stringify(result), privateNodeData)
  return result
}

test('one exact filesystem supports current and older labels, escapes, ordered and reordered gauges', () => {
  const result = check(metrics(), 'healthy', /可写/)
  assert.deepEqual(result.capacity, {
    memoryBp: 500,
    spaceBp: 1000,
    inodesBp: 800,
    writable: true,
    minMemoryPercent: 5,
    minSpacePercent: 10,
    minInodesPercent: 8,
  })
  for (const tags of [
    labels.replace('device_error="",', ''),
    labels.split(',').reverse().join(','),
    labels.replace('/dev/secret-disk', 'unit,\\n\\"}\\\\'),
  ])
    check(metrics({}, tags), 'healthy')
  check(metrics().replace(labels, labels.split(',').reverse().join(',')), 'healthy')
  check(
    metrics().replace(
      'node_filesystem_size_bytes{' + labels,
      'node_filesystem_size_bytes{' + labels.split(',').reverse().join(','),
    ),
    'healthy',
  )
  check(metrics().trimEnd().split('\n').reverse().join('\n') + '\n', 'healthy')
  check(metrics({ size_bytes: Number.MAX_SAFE_INTEGER, avail_bytes: 900719925474100 }), 'healthy')
})

test('availability excludes reserved blocks and floors each separate percentage near its boundary', () => {
  check(metrics({ available: 59999 }), 'unhealthy', /可用内存 4.99%\s<\s5%/)
  check(metrics({ avail_bytes: 99999 }), 'unhealthy', /可用磁盘 9.99%\s<\s10%/)
  check(metrics({ files_free: 799 }), 'unhealthy', /空闲 inode 7.99%\s<\s8%/)
  check(metrics({ avail_bytes: 0, files_free: 0 }), 'unhealthy', /0.00%/)
  check(metrics({ readonly: 1 }), 'unhealthy', /只读/)
  check(
    metrics({ available: 1200000, avail_bytes: 1000000, files_free: 10000 }),
    'healthy',
    /100.00%/,
  )
  check(
    metrics({ size_bytes: Number.MAX_SAFE_INTEGER, avail_bytes: 900719925474099 }),
    'unhealthy',
    /9.99%/,
  )
})

test('missing samples and collector or device failure are unknown, including exporters without inode totals', () => {
  for (const key of [
    'meminfo',
    'filesystem',
    'total',
    'available',
    'readonly',
    'device_error',
    'size_bytes',
    'avail_bytes',
    'files',
    'files_free',
  ])
    check(metrics({ [key]: null }), 'unknown')
  check(metrics({ meminfo: 0 }), 'unknown', /内存采集/)
  check(metrics({ filesystem: 0 }), 'unknown', /文件系统采集/)
  check(
    metrics({ device_error: 1, readonly: null, files: null, size_bytes: null }),
    'unknown',
    /设备采集/,
  )
  check(
    metrics({}, labels.replace('device_error=""', 'device_error="private-error"')),
    'unknown',
    /设备采集/,
  )
  check(metrics({}, labels.replace('/private-volume', '/private-volume2')), 'unknown', /挂载点/)
  check(metrics({ files: 0, files_free: 0 }), 'unknown', /总量/)
  check(metrics({ total: 0, available: 0 }), 'unknown')
  check(metrics({ size_bytes: 0, avail_bytes: 0 }), 'unknown')
  check(metrics({ files_free: 10001 }), 'unknown')
  check(metrics({ available: 1200001 }), 'unknown')
  check(metrics({ avail_bytes: 1000001 }), 'unknown')
  check(metrics({ readonly: 2 }), 'unknown')
  check(metrics({ device_error: 3 }), 'unknown')
  check(metrics({ filesystem: 2 }), 'unknown')
})

test('mixed devices, duplicate samples and labels, malformed escaping or extra target dimensions cannot grant health', () => {
  const body = metrics()
  for (const line of body.trimEnd().split('\n').slice(5))
    check(body + line + '\n', 'unknown', /重复/)
  const prefix = 'node_filesystem_readonly{' + labels
  for (const tags of [
    labels.replace('secret-disk', 'other'),
    labels.replace('ext4', 'xfs'),
    labels.replace('device_error="",', ''),
    labels + ',other="unknown"',
    labels + ',mountpoint="/private-volume"',
    labels.replace('"/dev/secret-disk"', '""'),
    labels.replace('/dev/secret-disk', '\\q'),
    labels.replace('secret-disk', 'bad\ufffd'),
    labels.replace('secret-disk', '\0'),
    labels.replace('secret-disk', 'a'.repeat(16384)),
    labels.replace('mountpoint', 'other'),
  ])
    check(body.replace(prefix, 'node_filesystem_readonly{' + tags), 'unknown')
  check(body.replace('collector="meminfo"', 'collector="meminfo",host="extra"'), 'unknown')
  check(body.replace('MemAvailable_bytes ', 'MemAvailable_bytes{host="other"} '), 'unknown')
  check(body.trimEnd(), 'unknown', /不完整/)
  check('\n'.repeat(65_536) + body, 'unknown', /行数/)
})

test('only exact safe counters are accepted, timestamps use milliseconds and ignore unrelated series', () => {
  const now = 1_900_000_000_000
  for (const val of [
    'NaN',
    '+Inf',
    '-Inf',
    '-1',
    '0x00',
    '1.5',
    '100e-3',
    '1e-999',
    '1.00000000000000001',
    '0.0001',
    '01+1',
    '1 extra',
    '9007199254740992',
  ])
    check(metrics({ readonly: val }), 'unknown')
  check(metrics({ size_bytes: '9007199254740992' }), 'unknown')
  check(metrics({ meminfo: '1.00000000000000001' }), 'unknown')
  check(metrics({ total: '1200.0e3', readonly: '0.0', device_error: '0e0' }), 'healthy')
  for (const delta of [-nodeFreshMs, 0, nodeFreshMs])
    check(metrics({ available: '60000 ' + (now + delta) }), 'healthy', undefined, now)
  for (const delta of [-nodeFreshMs - 1, nodeFreshMs + 1])
    check(metrics({ avail_bytes: '100000 ' + (now + delta) }), 'unknown', /时间戳/, now)
  check(metrics({ meminfo: '1 ' + now / 1000 }), 'unknown', /时间戳/, now)
  check(metrics().replace('extra"} 1', 'extra"} 1 12345'), 'healthy', undefined, now)
})

test('legacy memory checks keep the 5% minimum and reject duplicate or mixed source samples', () => {
  const body = 'node_memory_MemTotal_bytes 1000\nnode_memory_MemAvailable_bytes 50'
  assert.equal(nodeMetrics(body).status, 'healthy')
  assert.equal(nodeMetrics(body.replace(' 50', ' 49')).status, 'unhealthy')
  assert.equal(nodeMetrics(body.replaceAll('_bytes', '_bytes{host="one"}')).status, 'healthy')
  assert.equal(nodeMetrics(body.replace('_bytes', '_bytes{host="one"}')).status, 'unknown')
  assert.equal(nodeMetrics(body + '\n' + body).status, 'unknown')
  assert.equal(nodeMetrics(metrics({ filesystem: 0, files: null })).status, 'healthy')
  assert.equal(nodeMetrics(metrics({ meminfo: 0 })).status, 'unknown')
  assert.equal(nodeMetrics('').summary, '缺少主机内存指标')
})
