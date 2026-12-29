import {
  objectRoute,
  objectTarget,
  type ObjectKind,
  type ObjectTarget,
} from '../packages/contracts/kube-objects.ts'

export function targetFor(kind: ObjectKind): ObjectTarget {
  return objectTarget.parse({
    kind,
    namespace: 'private-ns',
    name: 'private-' + kind.toLowerCase(),
    uid: 'bbe88fd3-2e78-40f4-addd-728572492712',
  })
}

type Part = Record<string, unknown>
type Patches = Partial<Record<'metadata' | 'spec' | 'status', Part>>

export function bodyFor(target: ObjectTarget, now = Date.now(), patch: Patches = {}) {
  const { namespace, name, uid, kind } = target
  const metadata = {
    namespace,
    name,
    uid,
    generation: 5,
    resourceVersion: 'private-version',
    annotations: { note: 'private-note' },
    ...patch.metadata,
  }
  const build = (spec: Part, status: Part) => ({
    apiVersion: objectRoute(target).apiVersion,
    kind,
    metadata,
    spec: { ...spec, ...patch.spec },
    status: { ...status, ...patch.status },
  })
  switch (kind) {
    case 'StatefulSet':
      return build(
        { replicas: 2, template: { secret: 'private-args' } },
        {
          observedGeneration: 5,
          replicas: 2,
          readyReplicas: 2,
          currentReplicas: 2,
          updatedReplicas: 2,
          availableReplicas: 2,
          currentRevision: 'private-r5',
          updateRevision: 'private-r5',
        },
      )
    case 'DaemonSet':
      return build(
        { template: { secret: 'private-args' } },
        {
          observedGeneration: 5,
          desiredNumberScheduled: 3,
          currentNumberScheduled: 3,
          updatedNumberScheduled: 3,
          numberReady: 3,
          numberAvailable: 3,
          numberMisscheduled: 0,
        },
      )
    case 'Job':
      return build(
        { completions: 1 },
        {
          succeeded: 1,
          startTime: new Date(now - 30000).toISOString(),
          completionTime: new Date(now).toISOString(),
          uncountedTerminatedPods: {},
          conditions: [
            { type: 'SuccessCriteriaMet', status: 'True' },
            { type: 'Complete', status: 'True', message: 'private-message' },
          ],
        },
      )
    case 'PersistentVolumeClaim':
      return build(
        {
          accessModes: ['ReadWriteOnce'],
          volumeName: 'private-volume',
          resources: { requests: { storage: '1Gi' } },
        },
        { phase: 'Bound', accessModes: ['ReadWriteOnce'], capacity: { storage: '1024Mi' } },
      )
  }
}
