import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { Store } from '../apps/server/store.ts'
import { createServer } from '../apps/server/server.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { setupTemplate } from '../packages/contracts/setup.ts'
import { extendProject } from '../packages/contracts/project-setup.ts'
import { reviewProject, createProject } from '../scripts/project-setup.ts'
function prepare(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-team-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'company')
  const paths = initialize({
    directory: dir,
    project: 'HOME',
    name: 'Business',
    owner: 'Owner',
    runner: true,
  })
  const db = join(paths.data, 'delivery.sqlite')
  new Store(db).close()
  const file = join(root, 'team.project.json')
  const base = setupTemplate.parse(
    JSON.parse(readFileSync('deploy/examples/company.setup.json', 'utf8')),
  )
  const submit = (reuse: string[]) =>
    writeFileSync(file, JSON.stringify(extendProject(base, reuse)))
  const read = () => JSON.parse(readFileSync(paths.config, 'utf8'))
  const apply = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--experimental-strip-types',
          'scripts/projects.ts',
          ...args,
          '--dir',
          dir,
          '--from',
          file,
        ],
        { stdio: 'pipe', encoding: 'utf8' },
      ),
    )
  return { paths, file, base, dir, db, submit, read, apply }
}
test('project activation is opt-in for each existing user, uses the host lock and binds the current configuration', async (t) => {
  const { dir, file, db, paths, submit, base, read, apply } = prepare(t)
  const before = read(),
    readOld = () => readFileSync(join(paths.secrets, 'VIBEONE_OWNER_KEY'), 'utf8').trim(),
    old = readOld()
  assert.throws(() => extendProject(base, ['owner', 'owner']))
  assert.throws(() => extendProject(base, ['nobody']))
  submit([])
  assert.throws(() => reviewProject(dir, file), /Account already exists/)
  submit(['owner', 'developer'])
  assert.throws(() => reviewProject(dir, file), /unknown/)
  submit(['owner'])
  const preview = apply('plan')
  assert.deepEqual(preview, reviewProject(dir, file))
  assert.equal(preview.generated.length, 10)
  assert.deepEqual(read(), before)
  assert.equal(readdirSync(paths.secrets).length, 2)
  const lock = acquireLease(join(paths.data, 'service.lock.sqlite'))
  try {
    assert.throws(() => createProject(dir, file, preview.approval), /Stop/)
  } finally {
    lock.close()
  }
  writeFileSync(paths.config, JSON.stringify(before))
  assert.throws(() => createProject(dir, file, preview.approval), /mismatch/)
  const verified = reviewProject(dir, file)
  const result = apply('add', '--confirm', verified.approval)
  assert.equal(result.project, 'SHOP')
  assert.equal(readOld(), old)
  assert.equal(readdirSync(paths.secrets).length, 12)
  assert.ok(
    !readFileSync(join(dir, 'project-history', result.history + '.json'), 'utf8').includes(old),
  )
  assert.throws(() => reviewProject(dir, file), /already exists/)
  const config = fromFile(paths.config, paths.secrets)
  assert.notEqual(config.projects[0]!.runnerKey, config.projects[1]!.runnerKey)
  assert.equal(config.users.filter((u) => u.id === 'owner').length, 1)
  const access = config.secret(config.users.find((u) => u.id === 'developer')!.key!)
  const store = new Store(db)
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(async () => {
    await app.close()
    store.close()
  })
  const view = (token: string, id: string) =>
    app.inject({
      url: '/api/projects/' + id + '/workspace',
      headers: { authorization: 'Bearer ' + token, host: 'work.example' },
    })
  assert.equal((await view(old, 'HOME')).statusCode, 200)
  assert.equal((await view(old, 'SHOP')).statusCode, 200)
  assert.equal((await view(access, 'SHOP')).statusCode, 200)
  assert.equal((await view(access, 'HOME')).statusCode, 404)
})
test('projects respect disabled invitations, retired partitions and SSO identity ownership', (t) => {
  const { dir, file, db, paths, submit, read } = prepare(t)
  const store = new Store(db)
  store.db.exec(
    "INSERT INTO project_members(id,project,request,name,roles,version) VALUES('developer','HOME','a','Developer','[]',1)",
  )
  submit(['owner'])
  assert.throws(() => reviewProject(dir, file), /invitation/)
  store.db.exec(
    "DELETE FROM project_members WHERE id='developer'; INSERT INTO counters(project,value) VALUES('SHOP',18)",
  )
  assert.throws(() => reviewProject(dir, file), /history/)
  store.db.exec("DELETE FROM counters WHERE project='SHOP'")
  store.close()
  const raw = read()
  raw.users.push({ id: 'developer', subject: 'private-user-subject' })
  raw.oidc = {
    name: 'Company',
    issuer: 'https://accounts.example',
    clientId: 'demo-client',
    secret: 'SSO_SECRET',
  }
  writeFileSync(paths.config, JSON.stringify(raw))
  writeFileSync(join(paths.secrets, 'SSO_SECRET'), 'sso-secret-only-for-tests', { mode: 0o600 })
  submit(['owner', 'developer'])
  const plan = reviewProject(dir, file)
  assert.equal(plan.grants.find((g) => g.id === 'developer')?.source, 'sso')
  assert.doesNotMatch(JSON.stringify(plan), /private-user-subject|SSO_SECRET|sso-secret-only/)
  createProject(dir, file, plan.approval)
  assert.deepEqual(
    read().users.find((u: { id: string }) => u.id === 'developer'),
    { id: 'developer', subject: 'private-user-subject' },
  )
})
