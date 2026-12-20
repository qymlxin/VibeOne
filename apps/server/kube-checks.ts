import { z } from 'zod'
import {
  jobIsCurrent,
  kubeName,
  kubeNamespace,
  objectLabels,
  objectRoute,
  type ObjectKind,
  type ObjectProof,
  type ObjectTarget,
} from '../../packages/contracts/kube-objects.ts'
import type { Probe } from '../../packages/contracts/model.ts'

export type ObjectReading = Pick<Probe, 'status' | 'summary'> & { kubeObject?: ObjectProof }
export const uncertain = (kind: ObjectKind, reason: string): ObjectReading => ({
  status: 'unknown',
  summary: objectLabels[kind] + ' · ' + reason,
})
const failed = (kind: ObjectKind, reason: string): ObjectReading => ({
  status: 'unhealthy',
  summary: objectLabels[kind] + ' · ' + reason,
})
const passed = (proof: ObjectProof, summary: string): ObjectReading => ({
  status: 'healthy',
  summary: objectLabels[proof.kind] + ' · ' + summary,
  kubeObject: proof,
})

const count = z.int().nonnegative()
const nonempty = z.string().trim().min(1).max(253)
const envelope = z.object({
  apiVersion: z.string(),
  kind: z.string(),
  metadata: z.object({
    namespace: kubeNamespace,
    name: kubeName,
    uid: z.uuid(),
    generation: count.optional(),
    resourceVersion: nonempty,
    deletionTimestamp: z.string().nullish(),
  }),
  status: z.object({ observedGeneration: count.optional() }),
})
const condition = z.object({ type: nonempty, status: z.enum(['True', 'False', 'Unknown']) })
const conditions = z
  .array(condition)
  .max(64)
  .default([])
  .refine((rows) => new Set(rows.map((c) => c.type)).size === rows.length)

const stateful = z.object({
  spec: z.object({ replicas: count }),
  status: z.object({
    conditions,
    replicas: count,
    readyReplicas: count.default(0),
    availableReplicas: count.default(0),
    updatedReplicas: count.default(0),
    currentReplicas: count.default(0),
    currentRevision: nonempty.optional(),
    updateRevision: nonempty.optional(),
  }),
})
const daemon = z.object({
  spec: z.object({}),
  status: z.object({
    conditions,
    desiredNumberScheduled: count,
    currentNumberScheduled: count,
    updatedNumberScheduled: count.default(0),
    numberAvailable: count.default(0),
    numberReady: count,
    numberMisscheduled: count,
    numberUnavailable: count.default(0),
  }),
})

function controller(
  kind: 'StatefulSet' | 'DaemonSet',
  body: unknown,
  generation: number,
): ObjectReading {
  if (kind === 'StatefulSet') {
    const { spec, status } = stateful.parse(body)
    const n = spec.replicas
    if (!n) return failed(kind, '目标副本数为 0')
    if (status.conditions.length) return uncertain(kind, '存在未识别的控制器条件')
    const summary =
      '就绪 ' +
      status.readyReplicas +
      '/' +
      n +
      ' · 已更新 ' +
      status.updatedReplicas +
      ' · 可用 ' +
      status.availableReplicas
    if (
      [
        status.replicas,
        status.readyReplicas,
        status.updatedReplicas,
        status.availableReplicas,
        status.currentReplicas,
      ].some((x) => x !== n)
    )
      return failed(kind, summary + ' · 副本尚未一致')
    if (!status.currentRevision || !status.updateRevision)
      return uncertain(kind, '缺少工作负载修订')
    if (status.currentRevision !== status.updateRevision)
      return failed(kind, '当前修订与目标修订不一致')
    return passed({ kind, generation, replicas: n }, summary)
  }
  const { status } = daemon.parse(body)
  const n = status.desiredNumberScheduled
  if (!n) return failed(kind, '目标节点数为 0')
  if (status.conditions.length) return uncertain(kind, '存在未识别的控制器条件')
  const summary =
    '就绪节点 ' +
    status.numberReady +
    '/' +
    n +
    ' · 已更新 ' +
    status.updatedNumberScheduled +
    ' · 可用 ' +
    status.numberAvailable
  if (status.numberMisscheduled || status.numberUnavailable)
    return failed(
      kind,
      summary + ' · 误调度 ' + status.numberMisscheduled + ' · 不可用 ' + status.numberUnavailable,
    )
  if (
    [
      status.currentNumberScheduled,
      status.updatedNumberScheduled,
      status.numberReady,
      status.numberAvailable,
    ].some((x) => x !== n)
  )
    return failed(kind, summary + ' · 节点尚未一致')
  return passed({ kind, generation, nodes: n }, summary)
}

const time = z.iso.datetime({ offset: true })
const pending = z.array(nonempty).max(512).default([])
const job = z.object({
  spec: z.object({
    completions: z.int().positive().nullish(),
    suspend: z.boolean().default(false),
    managedBy: z.literal('kubernetes.io/job-controller').optional(),
    completionMode: z.enum(['Indexed', 'NonIndexed']).optional(),
  }),
  status: z.object({
    conditions,
    active: count.default(0),
    terminating: count.default(0),
    ready: count.default(0),
    succeeded: count.default(0),
    failedIndexes: z.string().optional(),
    uncountedTerminatedPods: z.object({ succeeded: pending, failed: pending }).optional(),
    startTime: time.optional(),
    completionTime: time.optional(),
  }),
})
function batch(body: unknown, maxAgeMinutes: number, now: number): ObjectReading {
  const { spec, status } = job.parse(body)
  const kind = 'Job'
  const flags = new Map(status.conditions.map((c) => [c.type, c.status]))
  if (spec.suspend || flags.get('Suspended') === 'True') return failed(kind, '任务已暂停')
  if (
    flags.get('Failed') === 'True' ||
    flags.get('FailureTarget') === 'True' ||
    status.failedIndexes
  )
    return failed(kind, '任务执行失败')
  if (
    status.conditions.some(
      (c) =>
        c.status === 'Unknown' ||
        !['Failed', 'FailureTarget', 'Suspended', 'SuccessCriteriaMet', 'Complete'].includes(
          c.type,
        ),
    )
  )
    return uncertain(kind, '任务条件未知')
  if (status.active || status.terminating || status.ready)
    return failed(kind, '仍有执行中或终止中的任务')
  const uncounted = status.uncountedTerminatedPods
  if (uncounted && (uncounted.succeeded.length || uncounted.failed.length))
    return uncertain(kind, '仍有未计数的结果')
  if (flags.get('Complete') !== 'True') return failed(kind, '尚未确认完成')
  if (flags.get('SuccessCriteriaMet') === 'False') return uncertain(kind, '任务完成条件不一致')
  if (status.succeeded < (spec.completions ?? 1)) return failed(kind, '未达到预期成功次数')
  if (!status.startTime || !status.completionTime) return uncertain(kind, '缺少任务起止时间')
  const start = Date.parse(status.startTime),
    end = Date.parse(status.completionTime)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end > now)
    return uncertain(kind, '任务时间与当前时钟不符')
  const proof = {
    kind,
    startedAt: new Date(start).toISOString(),
    completedAt: new Date(end).toISOString(),
    maxAgeMinutes,
    succeeded: status.succeeded,
  } as const
  if (!jobIsCurrent(proof, now)) return failed(kind, '完成已超过 ' + maxAgeMinutes + ' 分钟')
  return passed(
    proof,
    '成功 ' +
      status.succeeded +
      ' 次 · ' +
      proof.completedAt.slice(0, 19).replace('T', ' ') +
      ' UTC 完成 · 有效期 ' +
      maxAgeMinutes +
      ' 分钟',
  )
}

// Compare integral byte quantities exactly, including normalized decimal and binary units.
// The input and exponent bounds avoid large integer allocations on malformed responses.
export function storageBytes(value: string) {
  const match = /^(\d{1,20})(?:\.(\d{1,3}))?(Ki|Mi|Gi|Ti|Pi|Ei|[kMGTPE]|[eE][+-]?\d{1,2})?$/.exec(
    value,
  )
  if (!match) return
  const [, whole, fraction = '', unit = ''] = match
  const binary = unit.endsWith('i')
  const exponent =
    unit === ''
      ? 0
      : unit.length === 1
        ? ('kMGTPE'.indexOf(unit) + 1) * 3
        : binary
          ? 0
          : Number(unit.slice(1))
  if (Math.abs(exponent) > 21) return
  const shift = exponent - fraction.length
  const scale = binary ? 1024n ** BigInt('KMGTPE'.indexOf(unit[0]!) + 1) : 1n
  const numerator = BigInt(whole! + fraction) * scale * 10n ** BigInt(Math.max(shift, 0))
  const denominator = 10n ** BigInt(Math.max(-shift, 0))
  if (numerator % denominator) return
  const bytes = numerator / denominator
  if (bytes > 0n && bytes <= 9223372036854775807n) return bytes
}

const modes = z
  .array(z.enum(['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany', 'ReadWriteOncePod']))
  .min(1)
  .max(4)
  .refine((list) => new Set(list).size === list.length)
const claim = z.object({
  spec: z.object({
    volumeName: kubeName.optional(),
    accessModes: modes,
    resources: z.object({ requests: z.object({ storage: nonempty }) }),
    volumeAttributesClassName: z.string().optional(),
  }),
  status: z.object({
    phase: z.enum(['Pending', 'Bound', 'Lost']),
    conditions,
    capacity: z.object({ storage: nonempty }).optional(),
    accessModes: modes.optional(),
    allocatedResources: z.object({ storage: nonempty.optional() }).optional(),
    allocatedResourceStatuses: z.record(z.string(), nonempty).optional(),
    modifyVolumeStatus: z.object({ status: nonempty }).optional(),
    currentVolumeAttributesClassName: z.string().optional(),
  }),
})
function volume(body: unknown): ObjectReading {
  const kind = 'PersistentVolumeClaim'
  const { spec, status } = claim.parse(body)
  if (status.phase !== 'Bound')
    return failed(kind, status.phase === 'Lost' ? '卷绑定已丢失' : '等待卷绑定')
  if (!spec.volumeName || !status.capacity || !status.accessModes)
    return uncertain(kind, '缺少已绑定卷的容量或访问模式')
  if (
    status.conditions.some(
      (c) =>
        c.status === 'Unknown' ||
        ![
          'Resizing',
          'FileSystemResizePending',
          'ControllerResizeError',
          'NodeResizeError',
          'ModifyVolumeError',
          'ModifyingVolume',
        ].includes(c.type),
    )
  )
    return uncertain(kind, '卷条件未知')
  if (
    status.conditions.some((c) => c.status === 'True') ||
    Object.keys(status.allocatedResourceStatuses ?? {}).length
  )
    return failed(kind, '卷存在活动条件或容量调整尚未完成')
  if (
    status.modifyVolumeStatus ||
    spec.volumeAttributesClassName !== status.currentVolumeAttributesClassName
  )
    return failed(kind, '卷属性修改尚未完成')
  if (!spec.accessModes.every((mode) => status.accessModes!.includes(mode)))
    return failed(kind, '访问模式与声明不匹配')
  const requested = storageBytes(spec.resources.requests.storage),
    capacity = storageBytes(status.capacity.storage)
  const allocated = status.allocatedResources?.storage
  const reserved = allocated ? storageBytes(allocated) : requested
  if (!requested || !capacity || !reserved) return uncertain(kind, '无法核对存储容量')
  if (capacity < requested || capacity < reserved)
    return failed(kind, '当前容量低于声明或已分配容量')
  return passed(
    { kind, requestedBytes: String(requested), capacityBytes: String(capacity) },
    '已绑定 · 容量与访问模式符合声明',
  )
}

export function assessObject(
  target: ObjectTarget,
  body: unknown,
  now: number = Date.now(),
): ObjectReading {
  const kind = target.kind
  try {
    const { apiVersion, kind: actual, metadata, status } = envelope.parse(body)
    if (
      actual !== kind ||
      apiVersion !== objectRoute(target).apiVersion ||
      metadata.namespace !== target.namespace ||
      metadata.name !== target.name ||
      metadata.uid !== target.uid
    )
      return uncertain(kind, '对象身份或 API 版本不符，请核对 UID')
    if (metadata.deletionTimestamp != null) return uncertain(kind, '对象正在删除')
    const generation = metadata.generation
    if (status.observedGeneration !== undefined && status.observedGeneration !== generation)
      return uncertain(kind, '控制器尚未同步当前代次')
    if (kind === 'Job') return batch(body, target.maxAgeMinutes, now)
    if (kind === 'PersistentVolumeClaim') return volume(body)
    if (!generation || status.observedGeneration !== generation)
      return uncertain(kind, '未确认控制器代次')
    return controller(kind, body, generation)
  } catch {
    return uncertain(kind, 'API 返回的对象状态不完整或无法识别')
  }
}
