// Isolated K3s exercise only. All mutations pass through the production Deployment receiver.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { open } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { cluster, describe } from '../apps/deployer/cluster.ts'
import { delivery } from '../apps/deployer/delivery.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { serveReceiver } from '../apps/deployer/listener.ts'
import { receiverConfig, type Destination } from '../apps/deployer/settings.ts'
import { limitedText } from '../packages/contracts/http.ts'
import { asArtifact, validDigest } from '../packages/contracts/images.ts'
import { event, signedRequest } from '../packages/plugin-sdk/src/events.ts'
import type { Deployment, deploymentReceipt } from '../packages/plugin-sdk/src/delivery.ts'
import { privateLabDirectory, readPrivate } from './k3s-lab-credentials.ts'
import { k3sLab } from './k3s-deployment-fixture.ts'

type Receipt = ReturnType<typeof deploymentReceipt>
const {
  namespace,
  deployment,
  container,
  repository,
  address,
  port,
  kubernetes,
  marker,
  markerValue,
} = k3sLab
const endpoint = kubernetes + '/apis/apps/v1/namespaces/' + namespace + '/deployments/' + deployment
const receiptPath = '/api/hooks/LAB/receipts/test'

async function sink(key: string) {
  const receipts: Receipt[] = []
  const server = createServer(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== receiptPath ||
      req.headers.authorization !== 'Bearer ' + key
    )
      return res.writeHead(403).end()
    try {
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of req) {
        length += chunk.length
        if (length > 8192) throw Error('Too large')
        chunks.push(chunk)
      }
      const receipt: Receipt = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      assert.equal(receipt.requirement, 'LAB-1')
      receipts.push(receipt)
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ id: 'LAB-1', version: 1 + receipts.length }))
    } catch {
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const local = server.address()
  assert.ok(local && typeof local !== 'string')
  return {
    receipts,
    workspace: 'http://127.0.0.1:' + local.port,
    close: async () => {
      const done = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await done
    },
  }
}

async function traffic(expected: 'old' | 'new') {
  let good = 0
  const until = Date.now() + 15000
  while (Date.now() < until) {
    try {
      const response = await fetch('http://' + address + ':' + port + '/', {
        headers: { connection: 'close', 'cache-control': 'no-store' },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(2000),
      })
      const value = await limitedText(response, 64)
      good = response.status === 200 && value === expected + '\n' ? good + 1 : 0
      if (good === 5) return
    } catch {
      good = 0
    }
    await delay(180)
  }
  throw Error('Service check failed')
}

async function request(url: string, job: Deployment, signingKey: string, tamper = false) {
  const { body, headers } = signedRequest(
    event(
      job.project,
      job.attempt,
      'release.' + job.action + '.requested',
      job.requirement,
      new Date().toISOString(),
      job,
    ),
    signingKey,
  )
  const response = await fetch(url, {
    method: 'POST',
    body: body + (tamper ? ' ' : ''),
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  })
  await response.body?.cancel()
  return response.status
}

async function exercise(
  spec: Destination,
  dir: string,
  credentials: { token: string; signingKey: string; receiptKey: string },
  reader: string,
  receipts: Receipt[],
  old: string,
  next: string,
) {
  const before = asArtifact(old, spec.image)
  const after = asArtifact(next, spec.image)
  const api = cluster(spec, () => ({ ...credentials, token: reader }))
  async function verify(artifact: string, attempt?: string) {
    const current = await api.read()
    const status = describe(spec, current)
    assert.equal(current.metadata.annotations?.[marker], markerValue)
    assert.equal(current.spec.replicas, 1)
    assert.equal(current.spec.template?.spec.containers.length, 1)
    assert.equal(status.artifact, artifact)
    assert.equal(current.metadata.annotations?.['delivery.vibeone.io/attempt'], attempt)
    assert.equal(status.availableReplicas, 1)
    await traffic(artifact === before ? 'old' : 'new')
    return status.generation
  }
  const initial = await verify(before)
  console.info('PASS initial image, generation and five old responses')
  const path = join(dir, 'journal.sqlite')
  await (await open(path, 'wx', 0o600)).close()
  const journal = new Journal(path, spec)
  let patches = 0
  try {
    const send: typeof fetch = async (url, options) => {
      const method = options?.method
      const receipt = method === 'POST'
      assert.equal(url, receipt ? spec.workspace + receiptPath : endpoint)
      assert.equal(options?.redirect, 'error')
      assert.ok(receipt || method === 'GET' || method === 'PATCH')
      assert.ok(
        new Headers(options?.headers).get('authorization') ===
          'Bearer ' + (receipt ? credentials.receiptKey : credentials.token),
      )
      if (method === 'PATCH') {
        const ops = JSON.parse(String(options?.body))
        assert.ok(patches < 2)
        assert.deepEqual(
          ops.map((v: { op: string; path: string }) => [v.op, v.path]),
          [
            ['test', '/metadata/uid'],
            ['test', '/metadata/resourceVersion'],
            ['test', '/spec/template/spec/containers/0/name'],
            ['test', '/spec/template/spec/containers/0/image'],
            ['replace', '/spec/template/spec/containers/0/image'],
            ['add', '/metadata/annotations/delivery.vibeone.io~1attempt'],
          ],
        )
        assert.equal(ops[0].value, spec.image.uid)
        assert.equal(ops[2].value, container)
        assert.equal(ops[3].value, repository + '@' + (patches ? next : old))
        assert.equal(ops[4].value, repository + '@' + (patches ? old : next))
        assert.equal(ops[5].value, journal.active()?.job.attempt)
        patches++
      }
      return fetch(url, options)
    }
    const receiver = await serveReceiver(
      0,
      delivery(spec, () => credentials, journal, send),
      () => {},
    )
    try {
      assert.ok(receiver.address && typeof receiver.address !== 'string')
      const url = 'http://127.0.0.1:' + receiver.address.port + '/deploy'
      const push = (job: Deployment, tamper = false) =>
        request(url, job, credentials.signingKey, tamper)
      const deploy: Deployment = {
        image: spec.image,
        project: spec.project,
        environment: spec.environment,
        requirement: 'LAB-1',
        attempt: randomUUID(),
        release: randomUUID(),
        action: 'deploy',
        artifact: after,
        fallback: before,
      }
      const rollback: Deployment = {
        ...deploy,
        attempt: randomUUID(),
        action: 'rollback',
        artifact: before,
      }
      const submit = async (job: Deployment, success: boolean) => {
        assert.equal(await push(job), 202)
        assert.equal(await push(job), 202)
        const end = Date.now() + 125000
        while (Date.now() < end && journal.active()) {
          if (journal.active()?.state === 'uncertain') break
          await delay(120)
        }
        const entry = journal.get(job.attempt)
        assert.ok(entry?.state === 'settled' && entry.report)
        const rows = receipts.filter((x) => x.attempt === job.attempt)
        assert.deepEqual(rows, [entry.report])
        assert.equal(entry.report.artifact, job.artifact)
        assert.equal(entry.report.success, success)
        assert.equal(await push(job), 202)
        return entry.report.evidence
      }
      assert.equal(await push(deploy, true), 400)
      assert.equal(await push({ ...deploy, image: { ...spec.image, uid: randomUUID() } }), 400)
      assert.equal(await push({ ...deploy, artifact: 'tag:latest' }), 409)
      assert.equal(await push(rollback), 409)
      assert.equal(journal.active(), undefined)
      const stale = {
        ...deploy,
        artifact: before,
        fallback: after,
        attempt: randomUUID(),
        release: randomUUID(),
      }
      assert.match(await submit(stale, false), /Fallback differs/)
      assert.equal(patches, 0)
      assert.equal(await verify(before), initial)
      console.info(
        'PASS tampering, UID mismatch, unpinned image, early rollback and stale fallback rejected without mutation',
      )
      assert.match(await submit(deploy, true), /Ready 1\/1/)
      assert.equal(await verify(after, deploy.attempt), initial + 1)
      assert.equal(patches, 1)
      console.info('PASS new image, observed generation and five new responses')
      assert.match(await submit(rollback, true), /Ready 1\/1/)
      assert.equal(await verify(before, rollback.attempt), initial + 2)
      assert.equal(patches, 2)
      assert.equal(receipts.length, 3)
      assert.equal(journal.active(), undefined)
      assert.ok(
        [reader, ...Object.values(credentials)].every(
          (key) => !JSON.stringify(receipts).includes(key),
        ),
      )
      console.info(
        'PASS rollback, five old responses, duplicate suppression, two conditional patches and three receipts',
      )
    } finally {
      await receiver.close()
    }
  } finally {
    journal.close()
  }
}

export async function runDeploymentLab(dir: string, old: string, next: string) {
  assert.ok(validDigest(old) && validDigest(next) && old !== next)
  await privateLabDirectory(dir)
  const uid = await readPrivate(dir, 'vo-orders.uid')
  const reader = await readPrivate(dir, 'vo-reader.token')
  const token = await readPrivate(dir, 'vo-receiver.token')
  assert.ok(
    reader !== token &&
      [reader, token].every((x) => /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(x)),
  )
  const credentials = { token, receiptKey: randomUUID(), signingKey: randomUUID() }
  const sinkServer = await sink(credentials.receiptKey)
  try {
    const spec = receiverConfig.parse({
      project: 'LAB',
      environment: 'test',
      kubernetes,
      workspace: sinkServer.workspace,
      rolloutSeconds: 110,
      image: { namespace, deployment, container, repository, package: 'orders', uid },
    })
    await exercise(spec, dir, credentials, reader, sinkServer.receipts, old, next)
  } finally {
    await sinkServer.close()
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const [flag, dir, old, next] = process.argv.slice(2)
  if (
    process.platform !== 'linux' ||
    flag !== '--disposable' ||
    !dir ||
    !old ||
    !next ||
    process.argv.length !== 6
  )
    throw Error('On isolated K3s only, use --disposable DIRECTORY OLD_DIGEST NEW_DIGEST')
  await runDeploymentLab(dir, old, next).catch(() => {
    console.error(
      'Stopped. Inspect the isolated journal, workload and Service before proceeding. Do not replay writes.',
    )
    process.exitCode = 1
  })
}
