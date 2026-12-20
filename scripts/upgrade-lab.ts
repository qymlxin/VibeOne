// The operator must verify the prior release first. Never run arbitrary checkout code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { files, fromFile } from '../apps/server/instance.ts'
import { checkSnapshot, restore } from '../apps/server/recovery.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'

const origin = 'https://upgrade.example.invalid'
const filename = 'delivery.sqlite'
const fixture = String.raw`
import {join} from 'node:path'
import {initializeFromTemplate} from './apps/server/instance.ts'
import {demoConfig,seedDemo} from './apps/server/demo.ts'
import {snapshot} from './apps/server/recovery.ts'
const [directory,archive]=process.argv.slice(1)
const cfg=demoConfig('http://127.0.0.1:4317')
const project=cfg.projects[0]
const paths=initializeFromTemplate(directory,{
 format:'io.vibeone.setup.v1',project:project.id,name:project.name,requirePrototype:false,separateReviews:false,
 members:project.members.map(({id,name,roles})=>({id,name,role:roles[0]})),
 services:{runner:false,intake:true,alerts:true,metrics:true}
})
seedDemo(join(paths.data,'delivery.sqlite'),cfg)
await snapshot(paths.data,archive)
`
const incompatible = String.raw`
import { Store } from './apps/server/store.ts'
let refused = false
try {
 const store=new Store(process.argv[1])
 store.close()
} catch (err) {
 refused=err.message==='Database version is newer than this server'
}
if (!refused) process.exitCode=1
`

function baseline(file: string, end: number) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const records = db.prepare('SELECT * FROM records ORDER BY project,kind,id').all()
    const events = db.prepare('SELECT * FROM audit WHERE seq<=? ORDER BY seq').all(end)
    const counters = db.prepare('SELECT * FROM counters ORDER BY project').all()
    const requirements = records.filter((r) => r.kind === 'requirement')
    const evidence = records.filter((r) => r.kind === 'evidence').map((r) => String(r.id))
    const stages = new Set(requirements.map((r) => r.status))
    assert.ok(stages.has('done') && stages.has('definition') && stages.has('observation'))
    assert.ok(evidence.length > 0 && events.length > 0)
    return {
      records: records.length,
      requirements: requirements.length,
      evidence,
      events: events.length,
      digest: createHash('sha256')
        .update(JSON.stringify([records, events, counters]))
        .digest('hex'),
    }
  } finally {
    db.close()
  }
}
let step = 'locating a trusted prior release'
async function exercise(previous: string, root: string) {
  const prior = JSON.parse(readFileSync(join(previous, 'package.json'), 'utf8'))
  assert.equal(prior.name, 'vibeone')
  assert.equal(prior.version, '0.2.0')
  const paths = files(join(root, 'old')),
    file = join(paths.data, filename),
    archive = join(root, 'snapshot'),
    copy = join(root, 'restored')
  function legacy(code: string, ...args: string[]) {
    execFileSync(
      process.execPath,
      ['--experimental-strip-types', '--input-type=module', '-e', code, ...args],
      {
        cwd: previous,
        stdio: 'pipe',
        timeout: 30000,
        env: { PATH: process.env.PATH, HOME: root, TMPDIR: root },
      },
    )
  }
  step = 'generating a disposable 0.2.0 instance and snapshot'
  legacy(fixture, paths.dir, archive)
  step = 'checking the previous snapshot and its audit position'
  const old = await checkSnapshot(archive, 'verify', { scratch: root })
  assert.equal(old.schema, 4)
  const original = baseline(file, old.lastEvent)
  assert.deepEqual(baseline(join(archive, filename), old.lastEvent), original)
  const trial = await checkSnapshot(archive, 'drill', { scratch: root, sha256: old.sha256 })
  const recovered = await restore(archive, copy, { sha256: old.sha256 })
  assert.deepEqual(trial.recovered, recovered)
  assert.ok(recovered.schema > old.schema && recovered.lastEvent > old.lastEvent)
  const start = performance.now()
  const direct = new Store(file)
  direct.close()
  const migrateMs = Math.ceil(performance.now() - start)
  for (const [mode, path] of [
    ['upgrade', file],
    ['restore', join(copy, filename)],
  ] as const) {
    step = 'comparing records, counters and pre-existing audit history after ' + mode
    assert.deepEqual(baseline(path, old.lastEvent), original)
    const store = new Store(path)
    try {
      assert.equal(store.db.prepare('PRAGMA user_version').get()!.user_version, recovered.schema)
      assert.equal(
        store.history('VO')[0]!.seq,
        mode === 'upgrade' ? old.lastEvent : recovered.lastEvent,
      )
      const projected = store.db
        .prepare(
          "SELECT count(*) n FROM requirement_queue q JOIN records r ON r.project=q.project AND r.kind='requirement' AND r.id=q.id WHERE q.version=r.version AND q.status=r.status AND q.title=json_extract(r.body,'$.title')",
        )
        .get()
      assert.equal(projected!.n, original.requirements)
      step = 'loading the old instance credentials after ' + mode
      const config = fromFile(paths.config, paths.secrets)
      const admin = config.users[0]!
      assert.equal(config.projects[0]!.members.length, 6)
      const headers = {
        host: new URL(origin).host,
        authorization: 'Bearer ' + config.secret(admin.key!),
      }
      const app = await createServer({ origin, config, store })
      try {
        const base = '/api/projects/VO'
        assert.equal(
          (await app.inject({ url: base + '/workspace', headers: { host: headers.host } }))
            .statusCode,
          401,
        )
        for (const endpoint of [
          '/workspace',
          '/members',
          '/readiness',
          ...original.evidence.flatMap((id) => [
            '/requirements/' + id,
            '/requirements/' + id + '/evidence',
          ]),
        ]) {
          step = 'checking a protected ' + endpoint + ' read after ' + mode
          const result = await app.inject({ url: base + endpoint, headers })
          assert.equal(result.statusCode, 200)
          if (endpoint.endsWith('/evidence')) assert.equal(result.json().snapshot.project, 'VO')
        }
        step = 'writing the first project invitation after ' + mode
        const invite = await app.inject({
          method: 'POST',
          url: base + '/members',
          headers,
          payload: { action: 'invite', request: randomUUID(), name: 'Upgrade', roles: ['viewer'] },
        })
        assert.equal(invite.statusCode, 200)
        assert.ok(invite.json().code)
      } finally {
        await app.close()
      }
    } finally {
      store.close()
    }
    step = 'testing incompatible downgrade refusal after ' + mode
    legacy(incompatible, path)
    const restart = new Store(path)
    try {
      assert.equal(restart.db.prepare('SELECT COUNT(*) n FROM project_members').get()!.n, 1)
      assert.equal(restart.history('VO')[0]!.type, 'member.invite')
      assert.equal(restart.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok')
    } finally {
      restart.close()
    }
    assert.deepEqual(baseline(path, old.lastEvent), original)
  }
  step = 'verifying the untouched prior snapshot'
  await checkSnapshot(archive, 'verify', { scratch: root, sha256: old.sha256 })
  return {
    previous: prior.version,
    fromSchema: old.schema,
    toSchema: recovered.schema,
    records: original.records,
    requirements: original.requirements,
    archives: original.evidence.length,
    events: original.events,
    upgradeMs: migrateMs,
    drillMs: trial.elapsedMs,
    liveReads: true,
    newWrites: true,
    downgradeRefused: true,
  }
}
async function run() {
  const [flag, source, ...extras] = process.argv.slice(2)
  if (flag !== '--previous' || !source || extras.length) throw Error()
  const root = mkdtempSync(join(tmpdir(), 'vibeone-upgrade-'))
  try {
    console.info(JSON.stringify(await exercise(resolve(source), root), null, 2))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
try {
  await run()
} catch {
  console.error(
    'Upgrade exercise failed while ' +
      step +
      '. Use --previous TRUSTED_0.2.0_SOURCE with its server dependencies installed.',
  )
  process.exitCode = 1
}
