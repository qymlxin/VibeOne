import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Roots } from './roots.mjs'
import { Requests } from './requests.mjs'

test('the real helper binds reads and replayable snapshots to an active grant', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vo-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const project = join(dir, 'project')
  mkdirSync(project)
  const path = 'sample.txt'
  const write = (text) => writeFileSync(join(project, path), text)
  write('一')
  const roots = new Roots(dir, 'https://host', { user: 'me', project: 'VO', session: 'one' })
  const { current } = roots.add([project])
  const jobs = new Requests(
    fileURLToPath(
      new URL('../../../crates/workspace-tools/target/debug/vibeone-tools', import.meta.url),
    ),
    roots,
  )
  const call = (action, data) =>
    jobs.run('files', current, '/sessions/' + current + '/' + action, data)
  await assert.rejects(call('tree'))
  roots.enable('files', true)
  await assert.rejects(call('history'))
  await assert.rejects(call('file?path=..%2Ftest'))
  assert.equal((await call('tree')).entries[0].name, path)
  const body = { key: randomUUID(), path }
  await call('artifacts', body)
  write('二')
  assert.equal((await call('artifacts', body)).content.text, '一')
  assert.equal((await call('saved')).length, 1)
  assert.equal((await call('file?path=' + path)).text, '二')
  renameSync(project, project + '-moved')
  mkdirSync(project)
  await assert.rejects(call('tree'), /重新授权/)
})
