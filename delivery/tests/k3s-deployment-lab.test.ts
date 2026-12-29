import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runDeploymentLab } from '../scripts/k3s-deployment-lab.ts'
import { k3sLab } from '../scripts/k3s-deployment-fixture.ts'
import { readPrivate } from '../scripts/k3s-lab-credentials.ts'

test('local driver rehearsal verifies signed policy denials, one apply and one rollback against a controlled API', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vo-gateways-deploy-'))
  const original = process.env.NODE_EXTRA_CA_CERTS
  process.env.NODE_EXTRA_CA_CERTS = 'local-test'
  t.after(async () => {
    if (original) process.env.NODE_EXTRA_CA_CERTS = original
    else delete process.env.NODE_EXTRA_CA_CERTS
    await rm(dir, { recursive: true, force: true })
  })
  const uid = randomUUID()
  const writer = 'writer.temporary.token'
  const reader = 'reader.temporary.token'
  for (const [file, value] of Object.entries({
    'vo-orders.uid': uid,
    'vo-reader.token': reader,
    'vo-receiver.token': writer,
  })) {
    await writeFile(join(dir, file), value, { mode: 0o600 })
  }
  await assert.rejects(readPrivate(dir, '../elsewhere'))
  await symlink('vo-reader.token', join(dir, 'link'))
  await assert.rejects(readPrivate(dir, 'link'))
  await chmod(join(dir, 'vo-orders.uid'), 0o644)
  await assert.rejects(readPrivate(dir, 'vo-orders.uid'))
  await chmod(join(dir, 'vo-orders.uid'), 0o600)
  const old = 'sha256:' + 'a'.repeat(64),
    next = 'sha256:' + 'b'.repeat(64)
  const { namespace, deployment, container, marker, markerValue, repository } = k3sLab
  const annotations: Record<string, string> = { [marker]: markerValue }
  const meta = {
    uid,
    name: deployment,
    namespace,
    annotations,
    generation: 1,
    resourceVersion: '754',
  }
  const chosen = { name: container, image: repository + '@' + old }
  const actual = globalThis.fetch
  const requests: string[] = []
  const responses: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (/^http:\/\/127\.0\.0\.1:\d+\/(deploy|api\/hooks\/LAB\/receipts\/test)$/.test(input))
      return actual(input, init)
    if (input === 'http://10.43.0.149:8080/') {
      const value = chosen.image.endsWith(old) ? 'old' : 'new'
      responses.push(value)
      return new Response(value + '\n')
    }
    assert.equal(
      input,
      'https://127.0.0.1:6443/apis/apps/v1/namespaces/vo-deployment-lab/deployments/vo-orders',
    )
    const key = new Headers(init.headers).get('authorization')
    assert.ok(key === 'Bearer ' + reader || key === 'Bearer ' + writer)
    requests.push(init.method!)
    if (init.method === 'PATCH') {
      assert.equal(key, 'Bearer ' + writer)
      const ops = JSON.parse(String(init.body))
      assert.equal(ops[1].value, meta.resourceVersion)
      assert.equal(ops[3].value, chosen.image)
      chosen.image = ops[4].value
      annotations['delivery.vibeone.io/attempt'] = ops[5].value
      meta.generation++
      meta.resourceVersion = String(Number(meta.resourceVersion) + 1)
    }
    return Response.json({
      kind: 'Deployment',
      metadata: meta,
      spec: { replicas: 1, template: { spec: { containers: [chosen] } } },
      status: {
        replicas: 1,
        observedGeneration: meta.generation,
        availableReplicas: 1,
        readyReplicas: 1,
        updatedReplicas: 1,
      },
    })
  })
  await assert.rejects(runDeploymentLab(dir, old, old))
  await assert.rejects(runDeploymentLab(dir, old, 'latest'))
  assert.equal(requests.length, 0)
  delete annotations[marker]
  await assert.rejects(runDeploymentLab(dir, old, next))
  assert.deepEqual(requests, ['GET'])
  annotations[marker] = markerValue
  await runDeploymentLab(dir, old, next)
  assert.deepEqual(responses, [
    ...Array(10).fill('old'),
    ...Array(5).fill('new'),
    ...Array(5).fill('old'),
  ])
  assert.equal(requests.filter((x) => x === 'PATCH').length, 2)
  assert.equal(meta.generation, 3)
  assert.equal(chosen.image, repository + '@' + old)
  const journal = await readFile(join(dir, 'journal.sqlite'), 'utf8')
  for (const key of [reader, writer]) assert.equal(journal.includes(key), false)
})
