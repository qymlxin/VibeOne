import type { NodeCapacity, NodeCapacityProof } from '../../packages/contracts/node-capacity.ts'
import type { Probe } from '../../packages/contracts/model.ts'

export type NodeReading = Pick<Probe, 'status' | 'summary'> & { capacity?: NodeCapacityProof }
export const nodeFreshMs = 30_000
const memoryTotal = 'node_memory_MemTotal_bytes'
const memoryAvailable = 'node_memory_MemAvailable_bytes'
const collector = 'node_scrape_collector_success'
const filesystem = new Set(
  ['size_bytes', 'avail_bytes', 'files', 'files_free', 'readonly', 'device_error'].map(
    (name) => 'node_filesystem_' + name,
  ),
)
const invalid = '主机指标格式或数值无效'
const missingMount = '缺少指定挂载点的完整指标，请核查挂载点和文件系统采集器。'
const deviceFailure = '挂载点设备采集失败，请核查文件系统。'

// Only controlled reasons leave the parser. No upstream labels or raw samples become diagnostics.
class SampleIssue extends Error {}
function reject(reason = invalid): never {
  throw new SampleIssue(reason)
}

// Linux counters are integral even when the exporter uses scientific notation.
// Check the decimal digits as well as Number to avoid rounding fractional booleans into 0 or 1.
function counter(token: string) {
  if (token.length > 64) reject()
  const value = Number(token)
  if (!Number.isSafeInteger(value)) reject()
  const parsed = /^\+?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/.exec(token)
  if (!parsed) reject()
  const fraction = parsed[2] ?? ''
  const shift = Number(parsed[3] ?? 0) - fraction.length
  if (shift < 0 && /[1-9]/.test((parsed[1] + fraction).slice(shift))) reject()
  return value
}
function readLabels(line: string, start: number) {
  const labels = new Map<string, string>()
  let pos = start
  if (line[pos] === '{') {
    pos++
    const label = /[ \t]*([A-Za-z_]\w*)[ \t]*=[ \t]*"((?:[^"\\\r\n]|\\[\\n"])*)"[ \t]*([,}])/y
    if (line[pos] === '}') return { labels, pos: pos + 1 }
    for (;;) {
      label.lastIndex = pos
      const match = label.exec(line)
      if (!match || labels.has(match[1]!) || labels.size >= 32) reject()
      labels.set(
        match[1]!,
        match[2]!.replace(/\\([\\n"])/g, (_, part: string) => (part === 'n' ? '\n' : part)),
      )
      pos = label.lastIndex
      if (match[3] === '}') break
    }
  }
  return { labels, pos }
}
function readValue(tail: string, now: number) {
  const parsed = /^[ \t]+(\S+)(?:[ \t]+([+-]?\d{1,16}))?[ \t]*$/.exec(tail)
  if (!parsed) reject()
  if (parsed[2] && Math.abs(Number(parsed[2]) - now) > nodeFreshMs)
    reject('主机指标时间戳过旧或超前，请核对时钟和缓存。')
  return counter(parsed[1]!)
}

function gauges(body: string, policy: NodeCapacity | undefined, now: number) {
  if (policy && !body.endsWith('\n')) reject('主机指标返回不完整')
  const samples = new Map<string, number>()
  let device: string | undefined,
    memorySource: string | undefined,
    lines = 0
  // Bound both line work and retained state, even for bodies made up of empty rows.
  for (let start = 0; start < body.length;) {
    if (++lines > 65_536) reject('主机指标行数过多')
    let end = body.indexOf('\n', start)
    if (end === -1) end = body.length
    const line = body.slice(start, end).trimStart()
    start = end + 1
    if (!line.startsWith('node_')) continue
    const name = /^[\w:]+/.exec(line)![0]
    const mem = name === memoryTotal || name === memoryAvailable
    if (!mem && name !== collector && (!policy || !filesystem.has(name))) continue
    if (line.length > 16_384 || /[\0-\b\v-\x1f\x7f\ufffd]/.test(line)) reject()
    const { labels, pos } = readLabels(line, name.length)
    let key = name
    if (mem) {
      if (policy && labels.size) reject('内存指标须来自单台主机')
      const origin = JSON.stringify([...labels].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      if (memorySource !== undefined && memorySource !== origin) reject('内存指标来源不一致')
      memorySource = origin
    } else if (name === collector) {
      const source = labels.get('collector')
      if (source !== 'meminfo' && (!policy || source !== 'filesystem')) continue
      if (labels.size !== 1) reject()
      key = source
    } else {
      const mount = labels.get('mountpoint')
      if (!mount) reject()
      if (mount !== policy?.mountpoint) continue
      if (labels.get('device_error')) reject(deviceFailure)
      if (
        !labels.get('device') ||
        !labels.get('fstype') ||
        labels.size !== (labels.has('device_error') ? 4 : 3)
      )
        reject()
      const identity = JSON.stringify([
        labels.get('device'),
        labels.get('fstype'),
        labels.has('device_error'),
      ])
      if (device !== undefined && device !== identity) reject('挂载点设备或文件系统标签不一致')
      device = identity
    }
    if (samples.has(key)) reject('主机指标重复，无法确认唯一结果。')
    samples.set(key, readValue(line.slice(pos), now))
  }
  return samples
}
function ratio(available: number | undefined, total: number | undefined, missing: string) {
  if (available === undefined || total === undefined) reject(missing)
  if (total <= 0 || available > total) reject('主机指标总量为零或余量超过总量')
  return Number((BigInt(available) * 10_000n) / BigInt(total))
}
function comparison(title: string, bp: number, minimum: number) {
  return (
    title +
    ' ' +
    (bp / 100).toFixed(2) +
    '%\u00a0' +
    (bp >= 100 * minimum ? '≥' : '<') +
    '\u00a0' +
    minimum +
    '%'
  )
}

export function nodeMetrics(body: string, policy?: NodeCapacity, now = Date.now()): NodeReading {
  try {
    const values = gauges(body, policy, now)
    if ((policy || values.has('meminfo')) && values.get('meminfo') !== 1)
      reject('内存采集失败，请核查 Node Exporter 的 meminfo 采集器。')
    const memoryBp = ratio(values.get(memoryAvailable), values.get(memoryTotal), '缺少主机内存指标')
    if (!policy)
      return {
        status: memoryBp >= 500 ? 'healthy' : 'unhealthy',
        summary: '可用内存 ' + (Math.floor(memoryBp / 10) / 10).toFixed(1) + '% · 阈值 ≥ 5%',
      }
    if (values.get('filesystem') !== 1) reject('文件系统采集失败，请核查 Node Exporter。')
    if (!values.has('node_filesystem_device_error')) reject(missingMount)
    if (values.get('node_filesystem_device_error') !== 0) reject(deviceFailure)
    const readOnly = values.get('node_filesystem_readonly')
    if (readOnly === undefined) reject(missingMount)
    if (readOnly !== 0 && readOnly !== 1) reject()
    const spaceBp = ratio(
      values.get('node_filesystem_avail_bytes'),
      values.get('node_filesystem_size_bytes'),
      missingMount,
    )
    const inodesBp = ratio(
      values.get('node_filesystem_files_free'),
      values.get('node_filesystem_files'),
      missingMount,
    )
    if (readOnly === 1)
      return { status: 'unhealthy', summary: '挂载点只读，请核查文件系统和挂载策略。' }
    const { minMemoryPercent, minSpacePercent, minInodesPercent } = policy
    const summary = [
      comparison('可用内存', memoryBp, minMemoryPercent),
      comparison('可用磁盘', spaceBp, minSpacePercent),
      comparison('空闲 inode', inodesBp, minInodesPercent),
      '可写',
    ].join(' · ')
    if (
      memoryBp < 100 * minMemoryPercent ||
      spaceBp < 100 * minSpacePercent ||
      inodesBp < 100 * minInodesPercent
    )
      return { status: 'unhealthy', summary }
    return {
      status: 'healthy',
      summary,
      capacity: {
        memoryBp,
        spaceBp,
        inodesBp,
        minMemoryPercent,
        minSpacePercent,
        minInodesPercent,
        writable: true,
      },
    }
  } catch (error) {
    return { status: 'unknown', summary: error instanceof SampleIssue ? error.message : invalid }
  }
}
