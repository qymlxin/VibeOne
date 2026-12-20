import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { devNull, tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { prepare, snapshot, verifyCheckpoint } from '../apps/runner/workspace.ts'
import { runJob } from '../apps/runner/worker.ts'
import { order } from '../packages/contracts/runner.ts'
import { workerAccess, workerReport } from '../packages/contracts/worker-setup.ts'
import { selectTrial, trialKey, type Trial } from './sdk-trial-access.ts'

const project = 'TRIAL'
const host = 'acceptance.invalid'
const origin = 'https://' + host
const format = 'io.vibeone.sdk-trial.v1'
const limitMs = 5 * 60_000
const secret = () => randomBytes(32).toString('base64url')
const id = z.object({ id: z.string().min(1) })
const example = {
  title: '样例订单导出',
  description: '只导出符合筛选条件的样例订单，并遮盖联系方式。',
  owner: 'operator',
  criteria: ['筛选后只导出当前结果', '导出的联系方式已脱敏'],
  priority: 1,
}
const instruction =
  '请只读取仓库根目录中的 scenario.txt。在 summary 中逐字包含文件里 CHECK= 后的完整英文核对值。请用简短中文给出 brief 和一条待澄清的问题，保持只读。'
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Trial failed')
}

async function syntheticRepository(repo: string, marker: string) {
  await mkdir(repo, { mode: 0o700 })
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=' + devNull,
        '-c',
        'core.fsmonitor=false',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      {
        cwd: repo,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          LANG: 'C',
          GIT_TERMINAL_PROMPT: '0',
          GIT_ALLOW_PROTOCOL: 'file',
          GIT_CONFIG_GLOBAL: devNull,
          GIT_CONFIG_NOSYSTEM: '1',
        },
        stdio: 'ignore',
        windowsHide: true,
        timeout: 10_000,
      },
    )
  git('init', '--quiet', '--template=')
  await writeFile(
    join(repo, 'scenario.txt'),
    'Only sample orders. No customer data.\nCHECK=' + marker + '\n',
    { mode: 0o600, flag: 'wx' },
  )
  git('add', '--', 'scenario.txt')
  git(
    '-c',
    'user.name=Trial',
    '-c',
    'user.email=trial@example.invalid',
    'commit',
    '-q',
    '-m',
    'test: add a synthetic acceptance case',
  )
}

async function exercise(
  trial: Trial,
  key: string | undefined,
  root: string,
  store: Store,
  signal: AbortSignal,
) {
  const { engine } = trial
  const marker = 'VO' + randomBytes(12).toString('hex')
  const repo = join(root, 'source'),
    checkouts = join(root, 'work')
  const owner = secret(),
    token = secret()
  const config = loadConfig(
    {
      users: [{ id: 'operator', key: 'TRIAL_OPERATOR' }],
      projects: [
        {
          id: project,
          name: 'Isolated SDK acceptance',
          members: [{ id: 'operator', name: 'Trial', roles: ['admin'] }],
          runnerKey: 'TRIAL_WORKER',
          runnerPolicy: { engines: [engine], readOnly: true, dailyStarts: 1 },
        },
      ],
    },
    (name) => (name === 'TRIAL_OPERATOR' ? owner : name === 'TRIAL_WORKER' ? token : ''),
  )
  const app = await createServer({ store, config, origin })
  try {
    await syntheticRepository(repo, marker)
    const checkout = await prepare(repo, checkouts, project + '-1')
    const initial = (await snapshot(checkout, false)).checkpoint
    check(initial.files === 0)
    const call = async (url: string, credential: string, payload?: unknown): Promise<unknown> => {
      const result = await app.inject({
        method: payload === undefined ? 'GET' : 'POST',
        url,
        headers: {
          host,
          authorization: 'Bearer ' + credential,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        },
        ...(payload !== undefined ? { payload: JSON.stringify(payload) } : {}),
      })
      check(result.statusCode === 200)
      return result.json()
    }
    const endpoint = '/api/projects/' + project + '/'
    const jobApi = (action: string, body?: unknown) =>
      call('/api/runners/' + project + '/' + action, token, body)
    const command = (body: unknown) => call(endpoint + 'commands', owner, body)
    const recent = async () =>
      workerReport
        .parse(await call(endpoint + 'worker-setup', owner))
        .engines.find((e) => e.engine === engine)
    const policy = workerAccess.parse(await jobApi('check'))
    check(policy.readOnly && policy.engines.length === 1 && policy.engines[0] === engine)
    const instance = { instance: randomUUID(), engines: [engine], readOnly: true }
    check((await jobApi('poll', instance)) === null)
    const requirement = id.parse(
      await command({ type: 'requirement.create', items: [], value: example }),
    ).id
    check(requirement === project + '-1')
    const run = id.parse(
      await command({
        type: 'run.queue',
        role: 'analyst',
        engine,
        id: requirement,
        version: 1,
        instruction,
      }),
    ).id
    const job = order.parse(await jobApi('poll', instance))
    check(
      job.id === run &&
        job.requirement === requirement &&
        job.role === 'analyst' &&
        job.engine === engine &&
        job.project === project &&
        job.prompt.includes(instruction) &&
        !job.prompt.includes(marker),
    )
    const auth = { id: run, lease: job.lease, steps: [] }
    const heartbeat = async () =>
      z.object({ cancel: z.boolean() }).parse(await jobApi('heartbeat', auth))
    check(!(await heartbeat()).cancel)
    const connected = await recent()
    check(connected?.online && !connected.success)
    signal.throwIfAborted()
    if (!trial.billed) {
      check(!key)
      await command({ type: 'run.cancel', id: run })
      check((await heartbeat()).cancel)
      await jobApi('finish', { ...auth, completion: { status: 'failed', error: 'cancelled' } })
      check(store.get(project, 'run', run).status === 'cancelled' && !(await recent())?.success)
      verifyCheckpoint((await snapshot(checkout, false)).checkpoint, initial)
      return {
        mode: 'offline',
        provider: 'not-contacted',
        run: 'cancelled',
        credentialFileVariable: trial.source,
        notice:
          'One authorized analyst run can cause multiple billed provider requests. No production readiness claim.',
      }
    }

    // The real worker has the only SDK dispatch. No synthetic success, transport override or retry.
    check(key)
    failure = 'worker_failed'
    attempted = true
    await runJob(
      {
        url: origin,
        repo,
        root: checkouts,
        project,
        token,
        keys: { [engine]: key },
        readOnly: true,
        shareDiff: false,
      },
      job,
      jobApi,
      signal,
    )
    const record = store.get(project, 'run', run)
    if (record.status !== 'succeeded') {
      failure = record.error ?? 'worker_failed'
      throw Error()
    }
    failure = 'evidence_incomplete'
    const result = record.result
    const receipt = (await recent())?.success
    check(result && result.checkpoint && result.usage)
    check(
      result.summary.includes(marker) &&
        result.brief &&
        result.usage.output > 0 &&
        result.checkpoint.files === 0 &&
        receipt?.requirement === requirement &&
        receipt.role === 'analyst',
    )
    verifyCheckpoint(result.checkpoint, initial)
    verifyCheckpoint((await snapshot(checkout, false)).checkpoint, initial)
    return {
      mode: 'authorized',
      provider: 'completed',
      run: 'succeeded',
      receiptAt: receipt.at,
      usage: { input: result.usage.input, output: result.usage.output },
      structuredBrief: true,
      markerVerified: true,
    }
  } finally {
    await app.close()
  }
}

const stop = new AbortController()
const interrupt = () => stop.abort()
const timeout = setTimeout(interrupt, limitMs)
process.once('SIGTERM', interrupt)
process.once('SIGINT', interrupt)
const started = Date.now()
let failure = 'invalid_arguments'
let attempted = false
let trial: Trial | undefined
try {
  trial = selectTrial(process.argv.slice(2))
  failure = 'credential_file'
  const key = trialKey(trial, process.env)
  failure = 'local_setup'
  const root = await mkdtemp(join(tmpdir(), 'vo-sdk-trial-'))
  let result
  try {
    const store = new Store(':memory:')
    try {
      result = await exercise(trial, key, root, store, stop.signal)
    } finally {
      store.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
  stop.signal.throwIfAborted()
  console.info(
    JSON.stringify({
      format,
      engine: trial.engine,
      sdk: trial.sdk,
      scope: 'synthetic',
      readOnly: true,
      policy: 'verified',
      lease: 'verified',
      checkpoint: 'unchanged',
      elapsedMs: Date.now() - started,
      ...result,
    }),
  )
} catch {
  console.error(
    JSON.stringify({
      format,
      engine: trial?.engine,
      scope: 'synthetic',
      provider: attempted ? 'possibly-billed' : 'not-contacted',
      error: stop.signal.aborted ? 'stopped' : failure,
    }),
  )
  process.exitCode = 1
} finally {
  clearTimeout(timeout)
  process.removeListener('SIGTERM', interrupt)
  process.removeListener('SIGINT', interrupt)
}
