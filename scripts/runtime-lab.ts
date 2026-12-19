// Explicitly opt in on a throwaway Linux host. Never runs against a configured customer target.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { isGateway, runtimeKinds, runtimeReading, sha256 } from '../packages/contracts/runtime.ts'
import { asArtifact, validRepository } from '../packages/contracts/images.ts'
import { laboratory, server, until, sample, stop, type Kind } from './runtime-lab-support.ts'

async function exercise(
  kind: Kind,
  images: { repository: string; before: string; after: string },
  multi = false,
) {
  const signingKey = randomUUID(),
    token = randomUUID(),
    receiptKey = randomUUID()
  const reports = new Map<
    string,
    { attempt: string; success: boolean; artifact: string; evidence: string }
  >()
  const receiver = await server(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/api/hooks/LAB/receipts/test' ||
      req.headers.authorization !== 'Bearer ' + receiptKey
    ) {
      res.writeHead(401).end()
      return
    }
    const bytes: Buffer[] = []
    for await (const part of req) bytes.push(part)
    const receipt = JSON.parse(Buffer.concat(bytes).toString())
    assert.equal(receipt.requirement, 'LAB-1')
    reports.set(receipt.attempt, receipt)
    res.end(JSON.stringify({ id: 'LAB-1', version: 1 + reports.size }))
  })
  try {
    await laboratory(
      kind,
      'http://127.0.0.1:' + receiver.port,
      images,
      async ({ root, profile, port, before, after, runtime }) => {
        const keys = join(root, 'secrets')
        await mkdir(keys, { mode: 0o700 })
        for (const [name, value] of Object.entries({
          DEPLOY_SIGN: signingKey,
          DEPLOY_RECEIPT: receiptKey,
          RUNTIME_READ: token,
        }))
          await writeFile(join(keys, name), value, { mode: 0o600 })
        const url = 'http://127.0.0.1:' + port
        const child = spawn(
          process.execPath,
          ['--experimental-strip-types', 'apps/deployer/runtime/main.ts', 'serve', root],
          { stdio: 'inherit' },
        )
        try {
          await until(async () => {
            if (child.exitCode !== null) throw Error('Listener exited')
            return (await fetch(url + '/readyz').catch(() => undefined))?.ok || undefined
          })
          const status = async (digest?: string) => {
            const res = await fetch(
              url + '/status' + (digest ? '?candidate=' + encodeURIComponent(digest) : ''),
              { headers: { authorization: 'Bearer ' + token } },
            )
            if (!res.ok) return
            const data = runtimeReading.parse(await res.json())
            assert.deepEqual(data.target, runtime)
            return data
          }
          assert.equal((await fetch(url + '/status')).status, 401)
          const preview = await until(async () => {
            const result = await status(after)
            return result?.healthy ? result : undefined
          })
          assert.equal(preview.current.digest, before)
          assert.equal(preview.candidate?.digest, after)
          const verify = async (digest: string) => {
            const state = await status()
            assert.ok(state?.healthy)
            assert.equal(state.current.digest, digest)
            if ('pools' in profile) {
              const wrong = await sample(profile.port, 'invalid.example', '/orders/')
              assert.equal(wrong.status, 404)
              assert.equal((await sample(profile.port, profile.host, '/not-orders/')).status, 404)
              if (multi) {
                assert.equal(state.current.routes?.length, 3)
                for (const path of ['/', '/ORDERS/', '/orders-old/', '/billing-new/'])
                  assert.equal(
                    (await sample(profile.port, profile.host, path)).status,
                    404,
                    kind + ' rejected ' + path,
                  )
                for (const [path, route, expected] of [
                  ['/orders', 'r1', ''],
                  ['/orders/administer/', 'r1', ''],
                  ['/orders/admin', 'r2', 'green'],
                  ['/orders/admin/?x=1', 'r2', 'green'],
                  ['/orders/admin/42', 'r2', 'green'],
                  ['/billing', 'r3', digest === after ? 'blue' : 'green'],
                  ['/billing/42', 'r3', digest === after ? 'blue' : 'green'],
                ] as const) {
                  const result = await sample(profile.port, profile.host, path)
                  assert.equal(result.status, 200, path)
                  assert.equal(result.marker, digest, path)
                  assert.equal(result.route, route, path)
                  if (expected) assert.equal(result.body, expected, path)
                }
              }
              let green = 0
              for (let sampleNo = 0; sampleNo < 20; sampleNo++) {
                const result = await sample(profile.port, profile.host, '/orders/')
                assert.equal(result.status, 200)
                assert.equal(result.marker, digest)
                if (multi) assert.equal(result.route, 'r1')
                assert.ok(['green', 'blue'].includes(result.body))
                if (result.body === 'green') green++
              }
              assert.equal(green, digest === after ? 15 : 0)
              console.log(
                kind +
                  (multi ? ' 3 paths verified · blue ' : ' route verified · blue ') +
                  (20 - green) +
                  ' / green ' +
                  green +
                  ' · rejected other hosts and paths',
              )
            } else {
              const response = await sample(profile.port, 'localhost', '/')
              assert.equal(response.status, 200)
              assert.equal(response.body, digest === before ? 'old' : 'new')
            }
          }
          await verify(before)
          const release = randomUUID()
          const deploy = async (action: 'deploy' | 'rollback', digest: string) => {
            const job: Deployment = {
              runtime,
              action,
              artifact: asArtifact(digest, runtime),
              fallback: asArtifact(before, runtime),
              project: 'LAB',
              environment: 'test',
              requirement: 'LAB-1',
              release,
              attempt: randomUUID(),
            }
            const { body, headers } = signedRequest(
              event(
                job.project,
                job.attempt,
                'release.' + action + '.requested',
                job.requirement,
                new Date().toISOString(),
                job,
              ),
              signingKey,
            )
            const send = (data: string) =>
              fetch(url + '/deploy', { method: 'POST', body: data, headers })
            assert.equal((await send(body + ' ')).status, 400)
            assert.equal((await send(body)).status, 202)
            assert.equal((await send(body)).status, 202)
            const report = await until(async () => reports.get(job.attempt), 80)
            assert.equal(report.success, true, report.evidence)
            assert.equal(report.artifact, job.artifact)
            assert.ok(!report.evidence.includes(root))
            await verify(digest)
          }
          await deploy('deploy', after)
          await deploy('rollback', before)
          assert.equal(reports.size, 2)
          console.info(
            'PASS',
            kind,
            multi ? 'multi-path' : 'single',
            'signed change, duplicate suppression, live traffic, rollback and two receipts',
          )
        } finally {
          await stop(child)
        }
      },
      multi,
    )
  } finally {
    await receiver.close()
  }
}

const [opt, repository, before, after, ...selected] = process.argv.slice(2)
if (
  process.platform !== 'linux' ||
  opt !== '--disposable' ||
  !repository?.startsWith('127.0.0.1:') ||
  !validRepository(repository) ||
  before === after ||
  selected.some((k) => !runtimeKinds.includes(k as Kind))
)
  throw Error(
    'Run only on a disposable Linux host. Expected --disposable 127.0.0.1:PORT/REPOSITORY OLD_DIGEST NEW_DIGEST [KINDS...]',
  )
const images = { repository, before: sha256.parse(before), after: sha256.parse(after) }
for (const kind of selected.length ? (selected as Kind[]) : runtimeKinds) {
  await exercise(kind, images)
  if (isGateway(kind)) await exercise(kind, images, true)
}
