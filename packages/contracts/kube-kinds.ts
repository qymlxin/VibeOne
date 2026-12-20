// Display metadata is shared with the login shell. Keep schema validation in the feature bundle.
export const objectKinds = ['StatefulSet', 'DaemonSet', 'Job', 'PersistentVolumeClaim'] as const
export type ObjectKind = (typeof objectKinds)[number]
export const objectLabels: Record<ObjectKind, string> = {
  StatefulSet: 'StatefulSet',
  DaemonSet: 'DaemonSet',
  Job: 'Job',
  PersistentVolumeClaim: 'PVC',
}
