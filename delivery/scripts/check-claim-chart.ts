import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { localManifests } from './local-manifests.ts'
import { blankClaim, prepareClaim } from '../packages/contracts/claim-values.ts'
import { blankInstall } from '../packages/contracts/install-values.ts'
import { spawnSync } from 'node:child_process'

export function checkClaimChart(
  temp: string,
  helm: (args: string[], input?: string) => string,
  run: (file: string, name?: string) => string[],
  config: { env: NodeJS.ProcessEnv; cwd: string; encoding: 'utf8' },
) {
  const sample = 'deploy/examples/helm/backup.json'
  const chart = 'deploy/helm/vibeone-recovery'
  const base = JSON.parse(readFileSync(join(config.cwd, sample), 'utf8'))
  helm(['lint', '--strict', chart, '--namespace', base.namespace, '-f', sample])
  helm(['package', chart, '-d', temp])
  const packed = readdirSync(temp).filter(
    (name) => name.startsWith('vibeone-recovery-') && name.endsWith('.tgz'),
  )
  assert.equal(packed.length, 1)
  const file = join(temp, packed[0]!)
  const controls = { ...base, namespace: 'order-tools' }
  const proof = 'f'.repeat(64)
  const pullSecret = 'registry-login'
  const target = 'restored-orders'
  for (const action of ['backup', 'verify', 'drill', 'restore'] as const) {
    const backup = action === 'backup'
    const restore = action === 'restore'
    const keySecret = backup ? base.keySecret : 'verify-key'
    const output = prepareClaim({
      ...blankClaim(blankInstall),
      ...controls,
      action,
      sha256: proof,
      pullSecret,
      keySecret,
      target,
    })
    assert.ok('content' in output)
    const resources = localManifests(helm(run(file, 'review-run'), output.content))
    assert.equal(resources.length, 1)
    const job = resources[0]
    assert.equal(job.apiVersion, 'batch/v1')
    assert.equal(job.kind, 'Job')
    assert.equal(job.metadata.namespace, 'order-tools')
    assert.equal(job.metadata.name, 'vo-dr-review-run')
    assert.equal(job.spec.backoffLimit, 0)
    assert.equal(job.spec.parallelism, 1)
    assert.equal(job.spec.completions, 1)
    assert.equal(job.spec.activeDeadlineSeconds, 3600)
    const pod = job.spec.template.spec
    assert.equal(pod.automountServiceAccountToken, false)
    assert.equal(pod.enableServiceLinks, false)
    assert.equal(pod.restartPolicy, 'Never')
    assert.equal(pod.securityContext.runAsUser, 1000)
    assert.equal(pod.securityContext.runAsNonRoot, true)
    assert.equal(pod.securityContext.seccompProfile.type, 'RuntimeDefault')
    assert.deepEqual(pod.imagePullSecrets, [{ name: pullSecret }])
    assert.equal(pod.containers.length, 1)
    const c = pod.containers[0]
    assert.equal(c.image, base.image)
    assert.equal(c.env, undefined)
    assert.equal(c.envFrom, undefined)
    assert.equal(c.securityContext.allowPrivilegeEscalation, false)
    assert.equal(c.securityContext.readOnlyRootFilesystem, true)
    assert.deepEqual(c.securityContext.capabilities.drop, ['ALL'])
    assert.deepEqual(c.command, [
      'node',
      '--disable-warning=ExperimentalWarning',
      '--experimental-strip-types',
      'scripts/claim-job.ts',
    ])
    assert.deepEqual(c.args, [action, base.snapshot, ...(backup ? [] : [proof])])
    const volume = (name: string) =>
      pod.volumes.find((item: { name: string }) => item.name === name)
    const mount = (name: string) =>
      c.volumeMounts.find((item: { name: string }) => item.name === name)
    assert.equal(pod.volumes.length, backup || restore ? 5 : 4)
    assert.equal(c.volumeMounts.length, pod.volumes.length)
    assert.deepEqual(volume('key').secret, {
      defaultMode: 0o440,
      secretName: keySecret,
      items: [{ key: backup ? 'private.pem' : 'public.pem', path: 'ed25519.pem' }],
    })
    assert.equal(mount('key').subPath, 'ed25519.pem')
    assert.equal(mount('key').readOnly, true)
    assert.equal(volume('keys').emptyDir.medium, 'Memory')
    assert.deepEqual(volume('archive').persistentVolumeClaim, {
      claimName: base.archive,
      readOnly: !backup,
    })
    assert.equal(mount('archive').readOnly, !backup)
    if (backup) {
      assert.equal(mount('source').readOnly, true)
      assert.deepEqual(volume('source').persistentVolumeClaim, {
        claimName: base.source,
        readOnly: true,
      })
    } else assert.equal(volume('source'), undefined)
    if (restore) assert.deepEqual(volume('target').persistentVolumeClaim, { claimName: target })
    else assert.equal(volume('target'), undefined)
  }
  const restore = { action: 'restore', target, sha256: proof }
  const invalid = [
    { action: 'shell' },
    { namespace: 'wrong' },
    { snapshot: '../x' },
    { snapshot: 'a'.repeat(33) },
    { image: 'vibeone:dev' },
    { image: base.image.replace('.test/', '.test:65536/') },
    { image: base.image.replace('registry.corp.test', 'registry.example') },
    { source: '' },
    { archive: '' },
    { source: base.archive },
    { target },
    { sha256: proof },
    { keySecret: '' },
    { keySecret: '../root' },
    { pullSecret: base.keySecret },
    { kubeconfig: 'bad' },
    { command: ['shell'] },
    { extraVolumes: [] },
    { action: 'drill', sha256: proof },
    { action: 'verify', source: '' },
    { ...restore, sha256: '' },
    { ...restore, sha256: 'A'.repeat(64) },
    { ...restore, target: base.source },
    { ...restore, target: base.archive },
    { ...restore, source: '' },
    { ...restore, target: '' },
  ]
  for (const patch of invalid) {
    const result = spawnSync('helm', run(file), {
      ...config,
      input: JSON.stringify({ ...controls, ...patch }),
    })
    assert.equal(result.status, 1, 'Unexpected recovery render for ' + JSON.stringify(patch))
  }
  console.info(
    'Recovery chart • four packaged operations, isolated mounts, proof requirements and ' +
      invalid.length +
      ' rejected configurations passed',
  )
}
