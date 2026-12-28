import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  statSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  symlinkSync,
  mkdtempSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { Roots } from './roots.mjs'
import { Requests, skillProject } from './requests.mjs'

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

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vo-copies-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const project = join(dir, 'project')
  mkdirSync(project)
  const name = 'sample.txt'
  const file = join(project, name)
  writeFileSync(file, '正文 abc')
  const open = (user = 'alice') =>
    new Roots(dir, 'https://host', { user, project: 'VO', session: 'one' })
  const roots = open()
  const { current } = roots.add([project])
  roots.enable('files', true)
  const jobs = new Requests(
    fileURLToPath(
      new URL('../../../crates/workspace-tools/target/debug/vibeone-tools', import.meta.url),
    ),
    roots,
  )
  const call = (action, data, id = current) =>
    jobs.run('files', id, '/sessions/' + id + '/' + action, data)
  const capture = (key = randomUUID()) => call('artifacts', { key, path: name })
  return { project, file, roots, open, current, jobs, call, capture }
}

test('only individual bodies are fetched and receipts survive source removal', async (t) => {
  const { file, roots, current, call, capture } = fixture(t)
  const text = '测'.repeat(100000)
  writeFileSync(file, text)
  const { key } = await capture()
  unlinkSync(file)
  const list = await call('saved')
  assert.equal(list.length, 1)
  assert.deepEqual(Object.keys(list[0]).sort(), ['bytes', 'created', 'key', 'path', 'truncated'])
  assert.equal(list[0].truncated, true)
  assert.equal(list[0].bytes, 262143)
  assert.equal((await capture(key)).content.text, text.slice(0, 87381))
  assert.equal((await call('snapshot', { key })).text, text.slice(0, 87381))
  assert.ok(statSync(roots.index(current)).size < 1024)
  const [body] = readdirSync(roots.dir).filter((name) => name.endsWith('.txt'))
  const source = join(roots.dir, body)
  assert.equal(statSync(source).mode & 0o777, 0o600)
  renameSync(source, source + '.moved')
  assert.deepEqual(await call('saved'), list)
  await assert.rejects(call('snapshot', { key }), /无法读取/)
  symlinkSync(source + '.moved', source)
  await assert.rejects(call('snapshot', { key }), /无法读取/)
  await assert.rejects(call('artifacts', { key, path: 'other.txt' }), /冲突/)
  await assert.rejects(call('snapshot', { key: '../roots.json' }), /无效/)
  await assert.rejects(call('forget', { key: '../roots.json' }), /无效/)
})

test('concurrent capture, cancel, missing approval and delete one copy preserve other copies and sources', async (t) => {
  const { file, roots, jobs, call, capture } = fixture(t)
  const key = randomUUID()
  const [, , second] = await Promise.all([capture(key), capture(key), capture()])
  assert.equal((await call('saved')).length, 2)
  await assert.rejects(call('forget', { key }), /无法确认/)
  jobs.confirmDelete = async (record) => {
    assert.equal(record.key, key)
    assert.equal(record.content, undefined)
    return false
  }
  assert.equal(await call('forget', { key }), false)
  assert.equal((await call('saved')).length, 2)
  jobs.confirmDelete = async () => true
  assert.equal(await call('forget', { key }), true)
  await assert.rejects(call('snapshot', { key }), /已移除/)
  assert.equal((await call('saved')).length, 1)
  assert.equal((await call('snapshot', second)).text, '正文 abc')
  assert.equal(readFileSync(file, 'utf8'), '正文 abc')
  assert.equal(readdirSync(roots.dir).filter((name) => name.endsWith('.txt')).length, 1)
})

test('stale confirmation cannot delete after a session switch or permission revocation', async (t) => {
  const { roots, jobs, call, capture } = fixture(t)
  const item = await capture()
  let confirm
  jobs.confirmDelete = () =>
    new Promise((resolve) => {
      confirm = resolve
    })
  const stale = call('forget', item)
  await assert.rejects(call('forget', item), /无法确认/)
  jobs.close()
  confirm(true)
  await assert.rejects(stale, /已切换/)
  const denied = call('forget', item)
  roots.enable('files', false)
  confirm(true)
  await assert.rejects(denied, /未授权/)
  roots.enable('files', true)
  assert.equal((await call('snapshot', item)).text, '正文 abc')
})

test('unlink retains copies only for a newly approved matching directory and account', async (t) => {
  const { project, roots, current, open, call, capture } = fixture(t)
  const item = await capture()
  assert.equal(roots.artifactCount(current), 1)
  assert.throws(() => roots.change('remove', current), /重新确认/)
  await capture()
  assert.throws(() => roots.change('remove', current, 1), /重新确认/)
  roots.change('remove', current, 2)
  assert.deepEqual(roots.view().roots, [])
  await assert.rejects(call('saved'), /未授权/)
  const other = open('bob')
  assert.notEqual(other.add([project]).current, current)
  renameSync(project, project + '-old')
  mkdirSync(project)
  const replacement = roots.add([project]).current
  assert.notEqual(replacement, current)
  assert.deepEqual(await call('saved', null, replacement), [])
  await assert.rejects(call('snapshot', item, replacement), /已移除/)
  roots.change('remove', replacement)
  renameSync(project, project + '-new')
  renameSync(project + '-old', project)
  assert.equal(open().add([project]).current, current)
  assert.equal((await call('snapshot', item)).text, '正文 abc')
  renameSync(project, project + '-moved')
  mkdirSync(project)
  await assert.rejects(call('saved'), /重新授权/)
  await assert.rejects(call('snapshot', item), /重新授权/)
})

test('comparison restores exact reviewed bytes only after approval and saves the displaced text', async (t) => {
  const { file, roots, current, jobs, call, capture } = fixture(t)
  const item = await capture()
  const original = 'v2\r\n'
  const snapshot = '正文 abc'
  const restore = (body = { key: item.key, original, snapshot }) =>
    jobs.run('compare', current, '/sessions/' + current + '/restore', body)
  writeFileSync(file, original)
  await assert.rejects(call('restore', item), /无权限/)
  await assert.rejects(restore(), /未授权/)
  roots.enable('compare', true)
  await assert.rejects(restore(), /确认/)
  jobs.confirmChange = () => false
  await assert.rejects(restore(), /取消/)
  jobs.confirmChange = () => true
  await assert.rejects(restore({ key: item.key, original, snapshot: 'wrong' }), /快照/)
  await assert.rejects(restore({ key: item.key, original: 'wrong', snapshot }), /文件已变化/)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal((await call('saved')).length, 1)
  jobs.confirmChange = ({ detail }) => {
    assert.ok(detail.includes('sample.txt'))
    jobs.revoke()
    return true
  }
  await assert.rejects(restore(), /已切换/)
  jobs.confirmChange = () => {
    writeFileSync(file, 'racing')
    return true
  }
  await assert.rejects(restore(), /文件已变化/)
  assert.equal(readFileSync(file, 'utf8'), 'racing')
  writeFileSync(file, original)
  jobs.confirmChange = () => true
  roots.enable('files', false)
  assert.equal((await restore()).text, snapshot)
  assert.equal(readFileSync(file, 'utf8'), snapshot)
  roots.enable('files', true)
  const rows = await call('saved')
  assert.equal(rows.length, 2)
  assert.equal((await call('snapshot', rows[0])).text, original)
  assert.equal((await call('snapshot', rows[1])).text, snapshot)
})

test('replacing a reviewed snapshot body during confirmation invalidates restoration', async (t) => {
  const { file, roots, current, jobs, capture } = fixture(t)
  const { key } = await capture()
  roots.enable('compare', true)
  writeFileSync(file, 'v2')
  const body = readdirSync(roots.dir).find((name) => name.endsWith('.txt'))
  jobs.confirmChange = () => {
    writeFileSync(join(roots.dir, body), '正文 def')
    return true
  }
  await assert.rejects(
    jobs.run('compare', current, '/sessions/' + current + '/restore', {
      key,
      original: 'v2',
      snapshot: '正文 abc',
    }),
    /快照/,
  )
  assert.equal(readFileSync(file, 'utf8'), 'v2')
})

test('an exhausted recovery quota blocks restoration without replacing the working file', async (t) => {
  const { file, roots, current, jobs, capture } = fixture(t)
  const item = await capture()
  const [first] = roots.artifacts(current)
  const reserved = Array.from({ length: 49 }, () => ({
    ...first,
    id: randomUUID(),
    key: randomUUID(),
  }))
  writeFileSync(roots.index(current), JSON.stringify([first, ...reserved]))
  roots.enable('compare', true)
  writeFileSync(file, 'unpublished')
  jobs.confirmChange = () => true
  await assert.rejects(
    jobs.run('compare', current, '/sessions/' + current + '/restore', {
      key: item.key,
      original: 'unpublished',
      snapshot: '正文 abc',
    }),
    /50/,
  )
  assert.equal(readFileSync(file, 'utf8'), 'unpublished')
})

function operations(t) {
  const setup = fixture(t)
  const { current, jobs, roots } = setup
  const manage = (action, body) =>
    jobs.run('fileops', current, '/sessions/' + current + '/' + action, body)
  roots.enable('fileops', true)
  return { ...setup, manage }
}

test('new-file approval is bound to the selected directory and cannot replace a late collision', async (t) => {
  const { project, manage, jobs, call } = operations(t)
  const body = { path: 'new.txt', text: 'new' }
  const file = join(project, body.path)
  await assert.rejects(call('create', body), /无权限/)
  await assert.rejects(manage('manage', body), /无权限/)
  await assert.rejects(manage('create', body), /确认/)
  jobs.confirmChange = () => false
  await assert.rejects(manage('create', body), /取消/)
  assert.ok(!readdirSync(project).includes(body.path))
  jobs.confirmChange = () => {
    writeFileSync(file, 'late')
    return true
  }
  await assert.rejects(manage('create', body), /存在/)
  assert.equal(readFileSync(file, 'utf8'), 'late')
  unlinkSync(file)
  jobs.confirmChange = () => true
  await assert.rejects(manage('create', { ...body, path: '../other' }))
  await assert.rejects(manage('create', { ...body, path: 'secret.txt' }))
  await manage('create', body)
  assert.equal(readFileSync(file, 'utf8'), 'new')
  assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('private recovery survives restart and detach, refuses path substitutions and keeps collisions', async (t) => {
  const { project, manage, jobs, call, open, roots, current, file } = operations(t)
  const body = { path: 'sample.txt', original: '正文 abc' }
  await assert.rejects(call('trash', body), /无权限/)
  jobs.confirmChange = () => false
  await assert.rejects(manage('trash', body), /取消/)
  assert.equal(readFileSync(file, 'utf8'), body.original)
  jobs.confirmChange = () => true
  await manage('trash', body)
  assert.ok(!readdirSync(project).includes(body.path))
  const [item] = await manage('recovery')
  assert.deepEqual(Object.keys(item).sort(), ['bytes', 'created', 'key', 'path'])
  assert.equal(item.path, body.path)
  assert.equal(roots.artifactCount(current), 1)
  assert.throws(() => roots.change('remove', current), /重新确认/)
  roots.change('remove', current, 1)
  await assert.rejects(manage('recovery'), /未授权/)
  assert.equal(open().add([project]).current, current)
  const after = new Requests(jobs.binary, open(), null, () => true)
  const again = (action, data) =>
    after.run('fileops', current, '/sessions/' + current + '/' + action, data)
  assert.deepEqual(await again('recovery'), [item])
  await assert.rejects(again('recover', { key: '../other' }), /无效/)
  writeFileSync(file, 'late')
  await assert.rejects(again('recover', item), /已存在/)
  assert.equal(readFileSync(file, 'utf8'), 'late')
  assert.deepEqual(await again('recovery'), [item])
  unlinkSync(file)
  const { path, slot } = roots.vault(current, item.key)
  writeFileSync(join(path, slot), '正文 xyz')
  await assert.rejects(again('recover', item), /内容已变化/)
  writeFileSync(join(path, slot), body.original)
  await again('recover', { key: item.key, path: 'other.txt', store: { slot: 'other.txt' } })
  assert.equal(readFileSync(file, 'utf8'), body.original)
  assert.deepEqual(await again('recovery'), [])
  assert.equal(roots.artifactCount(current), 0)
  assert.deepEqual(readdirSync(project), ['sample.txt'])
  await assert.rejects(again('recover', item), /不存在/)
})

test('a stale source inode after confirmation leaves no phantom recovery record', async (t) => {
  const { manage, jobs, roots, current, file } = operations(t)
  const body = { path: 'sample.txt', original: '正文 abc' }
  jobs.confirmChange = () => {
    renameSync(file, file + '.moved')
    writeFileSync(file, body.original)
    return true
  }
  await assert.rejects(manage('trash', body), /已更改/)
  assert.equal(roots.artifactCount(current), 0)
  assert.deepEqual(await manage('recovery'), [])
  assert.equal(readFileSync(file, 'utf8'), body.original)
})

test('external editing passes one reviewed path to a fixed program and launches no other commands', async (t) => {
  const { project, jobs, manage, call } = operations(t)
  const path = 'notes $(echo invalid) ; file.txt'
  const input = join(project, path)
  const body = { editor: 'text', path, original: 'hello' }
  writeFileSync(input, body.original)
  const launched = []
  jobs.editor = {
    platform: 'darwin',
    available: () => true,
    launch: async (target) => {
      launched.push(target)
    },
  }
  jobs.confirmChange = () => false
  await assert.rejects(call('external', body), /无权限/)
  await assert.rejects(manage('external', body), /取消/)
  jobs.confirmChange = () => true
  await assert.rejects(manage('external', { ...body, editor: '/custom' }), /不支持/)
  await assert.rejects(manage('external', { ...body, path: '../other' }))
  jobs.confirmChange = () => {
    renameSync(input, input + '.old')
    writeFileSync(input, body.original)
    return true
  }
  await assert.rejects(manage('external', body), /替换/)
  assert.equal(launched.length, 0)
  jobs.confirmChange = () => true
  await manage('external', body)
  assert.equal(launched[0].binary, '/usr/bin/open')
  assert.deepEqual(launched[0].args, [
    '-a',
    '/System/Applications/TextEdit.app',
    jobs.roots.read().roots[0].path + '/' + path,
  ])
  jobs.editor.platform = 'linux'
  jobs.editor.available = (path) => path === '/usr/bin/gedit'
  await assert.rejects(manage('external', { ...body, editor: 'code' }), /未在标准/)
  await manage('external', body)
  assert.equal(launched[1].binary, '/usr/bin/gedit')
  assert.deepEqual(launched[1].args, [jobs.roots.read().roots[0].path + '/' + path])
  assert.equal(launched.length, 2)
})

test('linked Git metadata uses an explicit main-directory grant without granting file access', async (t) => {
  const { project, roots, current, jobs } = fixture(t)
  const main = join(project, '..', 'main')
  mkdirSync(main)
  const git = (...args) =>
    execFileSync(
      '/usr/bin/git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      {
        cwd: main,
        env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      },
    )
  git('init', '-q', '-b', 'main')
  writeFileSync(join(main, 'sample.txt'), 'base')
  git('add', 'sample.txt')
  git('commit', '-qm', 'initial')
  unlinkSync(join(project, 'sample.txt'))
  git('worktree', 'add', '-q', '-b', 'other', project)
  writeFileSync(join(main, 'outside.txt'), 'main only')
  roots.enable('changes', true)
  const request = (action, body) =>
    jobs.run('changes', current, '/sessions/' + current + '/' + action, body)
  await assert.rejects(request('changes', { repository: { path: main } }), /主仓库/)
  await assert.rejects(request('link', { path: main }), /无权限/)
  jobs.confirmChange = () => false
  await assert.rejects(
    jobs.link(current, () => main),
    /取消/,
  )
  assert.equal(roots.view().repository, undefined)
  jobs.confirmChange = () => {
    jobs.revoke()
    return true
  }
  await assert.rejects(
    jobs.link(current, () => main),
    /已切换/,
  )
  jobs.confirmChange = () => true
  await jobs.link(current, () => main)
  assert.deepEqual(Object.keys(roots.view().repository).sort(), ['id', 'kind', 'name'])
  assert.equal(roots.view().roots.length, 1)
  assert.equal((await request('changes')).branch, 'other')
  assert.equal((await request('history')).commits[0].subject, 'initial')
  await assert.rejects(request('file?path=outside.txt'))
  renameSync(main, main + '-old')
  mkdirSync(main)
  await assert.rejects(request('changes'), /主仓库已变化/)
  rmSync(main, { recursive: true })
  renameSync(main + '-old', main)
  await jobs.link(current)
  await assert.rejects(request('changes'), /主仓库/)
  await jobs.link(current, () => main)
  roots.enable('changes', false)
  roots.enable('changes', true)
  assert.equal(roots.view().repository, undefined)
  await assert.rejects(request('history'), /主仓库/)
})

test('image previews do not confer file, Git or mutation grants', async (t) => {
  const { project, roots, current, jobs, call } = fixture(t)
  const request = (action) => jobs.run('image', current, '/sessions/' + current + '/' + action)
  await assert.rejects(request('image?path=sample.txt'), /未授权/)
  roots.enable('image', true)
  writeFileSync(join(project, 'example.png'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await assert.rejects(call('image?path=example.png'), /无权限/)
  for (const action of ['file?path=sample.txt', 'tree', 'changes', 'create', 'trash']) {
    await assert.rejects(request(action), /无权限/)
  }
  await assert.rejects(request('image?path=example.png'), /有效/)
})

function taskFixture(t) {
  const setup = operations(t)
  const { project, current, roots, jobs } = setup
  const git = (...args) =>
    execFileSync(
      '/usr/bin/git',
      ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
      {
        cwd: project,
        env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      },
    )
  git('init', '-q', '-b', 'main')
  git('add', 'sample.txt')
  git('commit', '-qm', 'initial')
  roots.enable('tasks', true)
  const task = (action, body, instance = jobs) =>
    instance.run('tasks', current, '/sessions/' + current + '/' + action, body)
  jobs.installed = new Set(['tasks', 'fileops'])
  jobs.confirmChange = () => true
  return { ...setup, task, git }
}

test('task reviews survive commits and restart, compare dirty baselines, retain backups and undo one reviewed path', async (t) => {
  const { jobs, roots, current, project, file, call, task, git, open, manage } = taskFixture(t)
  writeFileSync(file, 'before dirty\n')
  const removed = join(project, 'missing.md')
  const added = join(project, 'added.txt')
  writeFileSync(removed, 'was present')
  writeFileSync(join(project, '.env'), 'unlisted')
  const body = { title: 'Local review', scope: '.' }
  await assert.rejects(call('begin', body), /无权限/)
  await assert.rejects(task('begin', { ...body, scope: '../' }), /范围/)
  jobs.confirmChange = () => false
  await assert.rejects(task('begin', body), /取消/)
  assert.equal((await task('tasks')).records.length, 0)
  jobs.confirmChange = () => true
  const { key } = await task('begin', body)
  await assert.rejects(task('begin', body), /先结束/)
  await assert.rejects(task('page', { key, page: 0 }), /尚未/)
  assert.equal(roots.artifactCount(current), 1)
  assert.throws(() => roots.change('remove', current), /重新确认/)
  const restart = new Requests(jobs.binary, open(), null, () => true)
  assert.equal((await task('tasks', null, restart)).records[0].title, body.title)
  writeFileSync(file, 'after\n')
  git('add', 'sample.txt')
  git('commit', '-qm', 'during review')
  writeFileSync(added, 'new')
  writeFileSync(join(project, 'binary'), Buffer.from([0, 1]))
  unlinkSync(removed)
  const result = await task('finish', { key }, restart)
  assert.equal(result.changes, 4)
  assert.equal(result.retained, false)
  assert.equal(readdirSync(roots.dir).filter((file) => file.endsWith('.task')).length, 1)
  const page = await task('page', { key, page: 0 })
  assert.deepEqual(
    page.changes.map((x) => x.path),
    ['added.txt', 'binary', 'missing.md', 'sample.txt'],
  )
  assert.equal(page.changes[1].preview, false)
  assert.ok(!JSON.stringify(page).includes('before dirty'))
  const review = async (path) => {
    const row = await task('detail', { key, path })
    return { key, path, before: row.before?.digest ?? null, after: row.after?.digest ?? null }
  }
  const diff = await task('detail', { key, path: 'sample.txt' })
  assert.equal(diff.before.text, 'before dirty\n')
  assert.equal(diff.after.text, 'after\n')
  const restore = await review('sample.txt')
  await assert.rejects(task('revert', { ...restore, before: 'bad' }), /核对/)
  writeFileSync(file, 'unreviewed')
  await assert.rejects(task('revert', restore), /不同/)
  assert.deepEqual(await task('detail', { key, path: 'sample.txt' }), diff)
  writeFileSync(file, 'after\n')
  jobs.confirmChange = () => false
  await assert.rejects(task('revert', restore), /取消/)
  assert.equal(readFileSync(file, 'utf8'), 'after\n')
  jobs.confirmChange = () => true
  await task('revert', restore)
  assert.equal(readFileSync(file, 'utf8'), 'before dirty\n')
  assert.equal(git('show', ':sample.txt').toString(), 'after\n')
  assert.equal((await call('snapshot', (await call('saved'))[0])).text, 'after\n')
  assert.equal(readFileSync(added, 'utf8'), 'new')
  const undoAdd = await review('added.txt')
  roots.enable('fileops', false)
  await assert.rejects(task('revert', undoAdd), /文件操作/)
  roots.enable('fileops', true)
  await task('revert', undoAdd)
  assert.equal((await manage('recovery'))[0].path, 'added.txt')
  const undoDelete = await review('missing.md')
  writeFileSync(removed, 'collision')
  await assert.rejects(task('revert', undoDelete), /存在/)
  assert.equal(readFileSync(removed, 'utf8'), 'collision')
  unlinkSync(removed)
  await task('revert', undoDelete)
  assert.equal(readFileSync(removed, 'utf8'), 'was present')
  await assert.rejects(task('revert', await review('binary')), /核对/)
  await task('discard', { key })
  assert.equal((await task('tasks')).records.length, 0)
  assert.ok(!readdirSync(roots.dir).some((path) => path.endsWith('.task')))
  assert.equal(readFileSync(file, 'utf8'), 'before dirty\n')
})

test('task integrity, admission, revocation and unchanged states fail closed', async (t) => {
  const { jobs, roots, current, task } = taskFixture(t)
  const body = { title: 'Simple', scope: 'sample.txt' }
  jobs.confirmChange = () => {
    jobs.revoke()
    return true
  }
  await assert.rejects(task('begin', body), /切换/)
  jobs.confirmChange = () => true
  const pending = await task('begin', body)
  const [slot] = readdirSync(roots.dir).filter((path) => path.endsWith('.task'))
  writeFileSync(join(roots.dir, slot), '{}')
  await assert.rejects(task('finish', pending), /不完整/)
  await task('discard', pending)
  for (let i = 0; i < 3; i++) {
    const item = await task('begin', body)
    const finished = await task('finish', item)
    assert.equal(finished.changes, 0)
    assert.equal((await task('page', { key: item.key, page: 0 })).total, 0)
  }
  await assert.rejects(task('begin', body), /已满/)
  assert.equal(roots.artifactCount(current), 3)
  roots.enable('tasks', false)
  await assert.rejects(task('tasks'), /未授权/)
})

test('a skill list is a separate grant, never a general hidden file permission', async (t) => {
  const { project, roots, current, jobs, call } = fixture(t)
  const relative = '.agents/skills/review/SKILL.md'
  const file = join(project, relative)
  mkdirSync(join(project, '.agents/skills/review'), { recursive: true })
  const text = '---\nname: review\ndescription: 查看差异\n---\n仅供查看\n'
  writeFileSync(file, text)
  const ask = (action, body) =>
    jobs.run('skills', current, '/sessions/' + current + '/' + action, body)
  const prompts = []
  jobs.confirmChange = (info) => {
    prompts.push(info)
    return true
  }
  await assert.rejects(ask('skills'), /未授权/)
  await assert.rejects(call('skills'), /无权限/)
  await assert.rejects(call('file?path=' + relative))
  roots.enable('skills', true)
  for (const route of [
    'file?path=' + relative,
    'tree',
    'changes',
    'artifacts',
    'save',
    'terminal',
    'tasks',
  ]) {
    await assert.rejects(ask(route), /无权限/)
  }
  await assert.rejects(ask('skills?path=/'), /仅可查看/)
  await assert.rejects(ask('skills', { path: relative }), /不接受路径/)
  await assert.rejects(ask('skill', { key: randomUUID() }), /失效/)
  assert.deepEqual(prompts, [])
  const list = await ask('skills')
  assert.equal(prompts.length, 1)
  assert.ok(prompts[0].detail.includes('project'))
  assert.equal(list.entries.length, 1)
  const [{ key }] = list.entries
  assert.deepEqual(list, { partial: false, entries: [{ name: 'review', source: 'agents', key }] })
  await assert.rejects(ask('skill', { key, path: relative }), /失效/)
  assert.equal(prompts.length, 1)
  assert.deepEqual(await ask('skill', { key }), { text, description: '查看差异' })
  assert.equal(prompts.length, 2)
  assert.ok(prompts[1].detail.includes(relative))
  assert.ok(!JSON.stringify(prompts).includes(text))
  await ask('skill', { key })
  assert.equal(prompts.length, 3)
  assert.deepEqual(readdirSync(roots.dir), ['roots.json'])
  assert.ok(!readFileSync(roots.file, 'utf8').includes(key))
  assert.equal(readFileSync(file, 'utf8'), text)
  jobs.revoke()
  await assert.rejects(ask('skill', { key }), /失效/)
})

test('skill selection is revoked by refresh, cancellation of authority or a file change', async (t) => {
  const { project, roots, current, jobs } = fixture(t)
  const dir = join(project, '.claude/skills/check')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'SKILL.md')
  writeFileSync(file, 'sample')
  const ask = (action, body) =>
    jobs.run('skills', current, '/sessions/' + current + '/' + action, body)
  roots.enable('skills', true)
  jobs.confirmChange = () => false
  await assert.rejects(ask('skills'), /已取消/)
  jobs.confirmChange = () => true
  const choose = async () => ({ key: (await ask('skills')).entries[0].key })
  const old = await choose()
  const item = await choose()
  await assert.rejects(ask('skill', old), /失效/)
  jobs.confirmChange = () => false
  await assert.rejects(ask('skill', item), /已取消/)
  jobs.confirmChange = () => {
    writeFileSync(file, 'new contents')
    return true
  }
  await assert.rejects(ask('skill', item), /已变化/)
  jobs.confirmChange = () => true
  writeFileSync(file, 'password = fixture')
  await assert.rejects(
    ask('skill', await choose()),
    (error) => !error.message.includes('fixture') && /安全/.test(error.message),
  )
  writeFileSync(file, 'before revocation')
  const selected = await choose()
  jobs.confirmChange = () => {
    jobs.revoke()
    return true
  }
  await assert.rejects(ask('skill', selected), /切换/)
  await assert.rejects(ask('skill', selected), /失效/)
  jobs.confirmChange = () => true
  const active = await choose()
  jobs.confirmChange = () => {
    roots.enable('skills', false)
    return true
  }
  await assert.rejects(ask('skill', active), /未授权/)
})

test('skill approval excludes the home directory, aliases and reserved ancestors', (t) => {
  const { project, roots } = fixture(t)
  const home = roots.read().roots[0].path
  const alias = project + '-link'
  symlinkSync(project, alias)
  assert.equal(skillProject(home, home), false)
  assert.equal(skillProject(home, alias), false)
  assert.equal(skillProject(home, project + '-missing'), false)
  for (const path of [
    '/home/name',
    '/Users/name',
    '/root',
    '/private/var/root',
    '/System/Applications/demo',
    '/usr/bin',
    '/tmp/Example.app/Resources',
    '/tmp/.claude/subdir',
    '/tmp/node_modules/foo',
    home + '/x\u202ey',
  ]) {
    assert.equal(skillProject(path, home), false, path)
  }
  assert.equal(skillProject(home + '/workspace', home), true)
})

test('the optional reader gets one complete text document under the active root', async (t) => {
  const { roots, current, jobs, project } = fixture(t)
  const send = (name, data) =>
    jobs.run('reader', current, '/sessions/' + current + '/' + name, data)
  const read = (path) => send('file?path=' + encodeURIComponent(path))
  writeFileSync(join(project, 'guide.md'), '# Project')
  await assert.rejects(read('guide.md'), /未授权/)
  roots.enable('reader', true)
  assert.equal((await read('guide.md')).text, '# Project')
  for (const ext of ['markdown', 'MDX', 'htm', 'HTML', 'svg']) {
    const path = '本机 文件.' + ext
    writeFileSync(join(project, path), 'preview')
    assert.equal((await read(path)).path, path)
  }
  for (const name of [
    'tree',
    'changes',
    'save',
    'image',
    'skill',
    'history',
    'artifacts',
    'search',
  ])
    await assert.rejects(send(name), /无权限/)
  await assert.rejects(read('sample.txt'), /只接受/)
  await assert.rejects(send('file?path=guide.md&path=another.md'), /只接受/)
  await assert.rejects(send('file?path=guide.md', {}), /只接受/)
  await assert.rejects(read('../guide.md'))
  symlinkSync(join(project, 'guide.md'), join(project, 'link.md'))
  await assert.rejects(read('link.md'))
  writeFileSync(join(project, 'binary.html'), Buffer.from([0, 255, 1]))
  await assert.rejects(read('binary.html'), /UTF-8/)
  writeFileSync(join(project, 'huge.md'), 'a'.repeat(256 * 1024 + 1))
  await assert.rejects(read('huge.md'), /256 KiB/)
  const pending = read('guide.md')
  roots.enable('reader', false)
  await assert.rejects(pending, /未授权/)
  await assert.rejects(read('guide.md'), /未授权/)
  assert.equal(roots.artifacts(current).length, 0)
})
