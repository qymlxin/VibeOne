import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { blankInstall } from '../packages/contracts/install-values.ts'
import { blankClaim, prepareClaim, type ClaimInput } from '../packages/contracts/claim-values.ts'

const base = blankClaim({
  ...blankInstall,
  namespace: 'vo-helm',
  claim: 'orders-data',
  image: 'registry.corp.test/team/vibeone@sha256:' + 'a'.repeat(64),
})
const backup = { ...base, snapshot: 'weekly', archive: 'orders-archive', keySecret: 'orders-sign' }
const restore = {
  ...backup,
  action: 'restore' as const,
  target: 'orders-new',
  keySecret: 'orders-check',
  sha256: 'e'.repeat(64),
}
const validate = (form: ClaimInput) => {
  const result = prepareClaim(form)
  assert.ok('content' in result)
  return result
}
test('a reviewed task uses exact local Helm arguments, with only the selected mounts and key name', () => {
  const file = validate(backup)
  assert.equal(file.content, readFileSync('deploy/examples/helm/backup.json', 'utf8'))
  assert.equal(
    file.check,
    'helm template backup-weekly ./deploy/helm/vibeone-recovery --namespace vo-helm --values weekly.backup.values.json',
  )
  assert.equal(
    validate({ ...backup, sha256: restore.sha256, target: 'hidden' }).content,
    file.content,
  )
  assert.deepEqual(JSON.parse(validate(restore).content), restore)
  for (const action of ['verify', 'drill'] as const) {
    const item = validate({ ...restore, action })
    const output = JSON.parse(item.content)
    assert.equal(output.sha256, restore.sha256)
    assert.equal(output.source, undefined)
    assert.equal(output.target, undefined)
    assert.equal(item.file, 'weekly.' + action + '.values.json')
    assert.doesNotMatch(item.check, /kubectl|install|upgrade/)
  }
  assert.equal(validate({ ...backup, snapshot: '1' + 's'.repeat(31) }).file.length, 51)
})
test('reject paths, unpinned images, colliding claims, key reuse and invalid proof before download', () => {
  const invalid: Partial<ClaimInput>[] = [
    { snapshot: '' },
    { snapshot: '../x' },
    { snapshot: 'x'.repeat(33) },
    { snapshot: '--flag' },
    { snapshot: 'a b' },
    { namespace: 'OTHER' },
    { namespace: 'a.b' },
    { namespace: 'other; echo leak' },
    { archive: '' },
    { source: '' },
    { source: restore.archive },
    { target: restore.archive },
    { target: restore.source },
    { target: '' },
    { image: 'app:latest' },
    { image: 'registry.example/app@sha256:' + 'a'.repeat(64) },
    { image: restore.image + '@other' },
    { image: restore.image.replace('.test/', '.test:65536/') },
    { image: restore.image.slice(0, -1) },
    { keySecret: '' },
    { keySecret: 'secret.pem' },
    { keySecret: 'orders-check', pullSecret: 'orders-check' },
    { pullSecret: '/usr' },
    { sha256: '' },
    { sha256: 'sha256:' + restore.sha256 },
    { sha256: 'A'.repeat(64) },
    { sha256: restore.sha256.slice(1) },
  ]
  for (const patch of invalid)
    assert.ok('error' in prepareClaim({ ...restore, ...patch }), JSON.stringify(patch))
})
