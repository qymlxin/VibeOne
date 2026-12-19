// Opt in only on disposable Linux. All fixtures, callbacks and credentials belong to this run.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { asArtifact, validDigest, validRepository } from '../packages/contracts/images.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { hostDelivery } from '../apps/deployer/runtime/engine.ts'
import { containerDriver } from '../apps/deployer/runtime/containers.ts'
import { hostSettings } from '../apps/deployer/runtime/profile.ts'
import { invoke, type Invoke } from '../apps/deployer/runtime/platform.ts'
import { laboratory, sample, server, until } from './runtime-lab-support.ts'

const exec = promisify(execFile)
const scenarios = ['missing-name', 'start-uncertain', 'activated'] as const
const engines = ['docker', 'podman'] as const
type Kind = (typeof engines)[number]
type Scenario = (typeof scenarios)[number]
type Images = { repository: string; before: string; after: string }

async function exercise(kind: Kind, scenario: Scenario, images: Images) {
  const signingKey = randomUUID(),
    receiptKey = randomUUID()
  const reports: { attempt: string; success: boolean; artifact: string }[] = []
  const receiver = await server(async (req, res) => {
    if (
      req.method !== 'POST' ||
      req.url !== '/api/hooks/LAB/receipts/test' ||
      req.headers.authorization !== 'Bearer ' + receiptKey
    ) {
      res.writeHead(401).end()
      return
    }
    const pieces: Buffer[] = []
    for await (const piece of req) pieces.push(piece)
    reports.push(JSON.parse(Buffer.concat(pieces).toString()))
    res.end(JSON.stringify({ id: 'LAB-1', version: 1 + reports.length }))
  })
  try {
    await laboratory(
      kind,
      'http://127.0.0.1:' + receiver.port,
      images,
      async ({ root, profile, runtime, before, after }) => {
        if (profile.kind !== kind) throw Error('Unexpected engine')
        const keys = join(root, 'secrets'),
          data = join(root, 'data')
        await mkdir(keys, { mode: 0o700 })
        await mkdir(data, { mode: 0o700 })
        for (const [name, key] of Object.entries({
          DEPLOY_SIGN: signingKey,
          DEPLOY_RECEIPT: receiptKey,
          RUNTIME_READ: randomUUID(),
        }))
          await writeFile(join(keys, name), key, { mode: 0o600, flag: 'wx' })
        const { spec, secrets } = hostSettings(root)
        const attempt = randomUUID()
        const job: Deployment = {
          project: 'LAB',
          environment: 'test',
          requirement: 'LAB-1',
          release: randomUUID(),
          action: 'deploy',
          attempt,
          runtime,
          artifact: asArtifact(after, runtime),
          fallback: asArtifact(before, runtime),
        }
        async function cli(command: string, expected = 0, flag?: string) {
          const args = [
            '--experimental-strip-types',
            'apps/deployer/runtime/main.ts',
            command,
            root,
            attempt,
          ]
          if (flag) args.push(flag)
          const result = await exec(process.execPath, args, { encoding: 'utf8', timeout: 90_000 })
            .then(({ stdout }) => ({ code: 0, stdout }))
            .catch((error: { code: unknown; stdout: string }) => ({
              code: error.code,
              stdout: error.stdout,
            }))
          assert.equal(result.code, expected, kind + ' ' + scenario + ' ' + command)
          return result.stdout ? JSON.parse(result.stdout) : undefined
        }
        async function checkBody(expected: string) {
          await until(async () => {
            const row = await sample(profile.port, '127.0.0.1', '/').catch(() => undefined)
            return row?.status === 200 && row.body === expected ? true : undefined
          })
        }
        await checkBody('old')
        const driver = containerDriver(profile, runtime.profile, spec.rolloutSeconds)
        const prior = await driver.read()
        assert.equal(prior.healthy, true)
        assert.equal(prior.current.digest, before)
        let interrupted = false
        function interrupt(): never {
          interrupted = true
          throw Error('Lab interruption')
        }
        const inject: Invoke = async (program, args, options) => {
          assert.equal(program, kind)
          const start = args[0] === 'container' && args[1] === 'start'
          // Preserve the recorded start intent while simulating loss before dispatch.
          if (scenario === 'start-uncertain' && start) interrupt()
          const output = await invoke(program, args, options)
          if (
            scenario === 'missing-name' &&
            args[1] === 'rename' &&
            args[3] === profile.name + '-vo-previous'
          )
            interrupt()
          if (scenario === 'activated' && start) interrupt()
          return output
        }
        const lease = acquireLease(join(data, 'receiver.lock.sqlite'))
        const journal = new Journal(join(data, 'attempts.sqlite'), spec)
        try {
          const engine = hostDelivery(
            spec,
            secrets,
            journal,
            containerDriver(profile, runtime.profile, spec.rolloutSeconds, inject),
          )
          const request = event(
            job.project,
            attempt,
            'release.deploy.requested',
            job.requirement,
            new Date().toISOString(),
            job,
          )
          const { body, headers } = signedRequest(request, signingKey)
          const accepted = engine.accept(Buffer.from(body), headers)
          const entry = await accepted.start!(new AbortController().signal)
          assert.equal(interrupted, true)
          assert.equal(entry.state, 'uncertain')
          assert.equal(engine.accept(Buffer.from(body), headers).start, undefined)
          assert.equal(reports.length, 0)
          await cli('reconcile', 1)
        } finally {
          journal.close()
          lease.close()
        }
        const preview = await cli('reconcile', scenario === 'start-uncertain' ? 1 : 0)
        assert.equal(preview.attempt, attempt)
        assert.deepEqual(preview.runtime, runtime)
        assert.equal(preview.slots.standby.identity, prior.identity)
        await cli('restore', 1, '--approve=' + hash('unreviewed'))
        assert.equal(reports.length, 0)
        if (scenario === 'missing-name') {
          assert.equal(preview.slots.official, null)
          assert.equal(preview.slots.stage.role, 'candidate')
          assert.equal(preview.slots.stage.status, 'created')
          assert.equal(preview.slots.stage.digest, after)
          assert.deepEqual(preview.decision, {
            action: 'restore',
            steps: ['return-original-name', 'start-original', 'park-candidate'],
          })
          const { approval, ...reviewed } = preview
          assert.equal(approval, hash(JSON.stringify(reviewed)))
          // This disposable exercise stands in for an on-host administrator checking all of the above.
          const result = await cli('restore', 0, '--approve=' + approval)
          assert.equal(result.decision.action, 'check-original')
          assert.equal(result.reviews[0].approval, approval)
          assert.equal(result.slots.standby.identity, preview.slots.stage.identity)
          assert.equal(result.slots.standby.status, 'created')
          assert.equal(result.slots.stage, null)
          assert.equal(reports.length, 0)
          await cli('restore', 1, '--approve=' + approval)
          await checkBody('old')
          assert.deepEqual(await driver.read(), prior)
          assert.equal((await cli('recover', 0, '--verified-unchanged')).state, 'settled')
        } else {
          assert.ok(!('approval' in preview))
          assert.equal(preview.checkpoint, 'starting')
          if (scenario === 'start-uncertain') {
            assert.equal(preview.decision.action, 'manual-review')
            assert.equal(preview.slots.official.status, 'created')
            assert.equal((await cli('recover', 1, '--verified-unchanged')).state, 'uncertain')
            assert.equal(reports.length, 0)
            return
          }
          assert.equal(preview.decision.action, 'observe')
          await checkBody('new')
          assert.equal((await driver.read()).current.digest, after)
          assert.equal((await cli('recover')).state, 'settled')
        }
        assert.equal((await cli('recover')).state, 'settled')
        assert.equal(reports.length, 1)
        assert.equal(reports[0]!.attempt, attempt)
        assert.equal(reports[0]!.artifact, job.artifact)
        assert.equal(reports[0]!.success, scenario === 'activated')
      },
    )
    console.info('PASS', kind, scenario)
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
  !before ||
  !after ||
  !validDigest(before) ||
  !validDigest(after) ||
  before === after ||
  selected.some((kind) => !engines.includes(kind as Kind)) ||
  process.env.DOCKER_HOST ||
  process.env.CONTAINER_HOST
)
  throw Error(
    'Disposable local Linux only. Expected --disposable 127.0.0.1:PORT/REPOSITORY OLD_DIGEST NEW_DIGEST [docker podman]',
  )
for (const kind of selected.length ? new Set(selected as Kind[]) : engines) {
  if (kind === 'docker') {
    const endpoint = await invoke('docker', [
      'context',
      'inspect',
      '--format',
      '{{.Endpoints.docker.Host}}',
    ])
    if (!endpoint.startsWith('unix:///')) throw Error('Expected a local Docker socket')
  }
  for (const scenario of scenarios) await exercise(kind, scenario, { repository, before, after })
}
