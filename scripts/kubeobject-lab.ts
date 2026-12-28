// Opt-in, read-only K3s exercise on the local throwaway host. No kubeconfig or discovery.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { privateLabDirectory, readPrivate } from './k3s-lab-credentials.ts'
import { readObject } from '../apps/server/kube-client.ts'
import {
  objectTarget,
  objectKinds,
  type ObjectTarget,
  type ObjectKind,
} from '../packages/contracts/kube-objects.ts'

const namespace = 'vo-object-lab'
const names: Record<ObjectKind, string> = {
  StatefulSet: 'vo-orders',
  DaemonSet: 'vo-collector',
  Job: 'vo-verify',
  PersistentVolumeClaim: 'vo-data',
}

export async function labRead(target: ObjectTarget, token: string) {
  const parsed = objectTarget.safeParse(target)
  if (
    !parsed.success ||
    parsed.data.namespace !== namespace ||
    names[parsed.data.kind] !== parsed.data.name
  )
    return
  return readObject('https://127.0.0.1:6443', parsed.data, token)
}

async function main() {
  const dir = process.argv[2]
  assert.ok(dir && process.argv.length === 3)
  await privateLabDirectory(dir)
  const token = await readPrivate(dir, 'token')
  assert.ok(token.split('.').length === 3)
  const pending = await Promise.all(
    objectKinds.map(async (kind) => {
      const name = names[kind]
      const uid = await readPrivate(dir, name + '.uid')
      return objectTarget.parse({ kind, name, namespace, uid })
    }),
  )
  for (const target of pending) {
    const kind = target.kind
    const live = await labRead(target, token)
    console.log(kind, live?.status, live?.summary)
    assert.ok(live?.status === 'healthy' && live.kubeObject?.kind === kind)
    const mismatch = await labRead({ ...target, uid: randomUUID() }, token)
    assert.ok(
      mismatch?.status === 'unknown' && mismatch.summary.includes('UID') && !mismatch.kubeObject,
    )
    const denied = await labRead(target, 'invalid-lab-token')
    assert.ok(denied?.status === 'unknown' && denied.summary.includes('get') && !denied.kubeObject)
    assert.equal(await labRead({ ...target, name: 'not-allowlisted' }, token), undefined)
    assert.equal(await labRead({ ...target, namespace: 'other' }, token), undefined)
    console.log(
      'PASS',
      kind,
      'verified, UID mismatch blocked, invalid token denied, other targets skipped',
    )
  }
}

if (import.meta.main)
  main().catch(() => {
    console.error(
      'K3s lab failed. Check the local CA, readiness, date, UID bindings and private directory (0700 with 0600 files).',
    )
    process.exitCode = 1
  })
