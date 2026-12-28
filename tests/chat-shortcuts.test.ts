import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftApps, replaceToken } from '../apps/web/chat/shortcuts.ts'
import { trigger } from '../apps/web/chat/host.ts'
import type { Bundle } from '../apps/web/chat/catalog.ts'

test('only write Apps participate and duplicate shortcut suffixes remain distinct', () => {
  function app(id: string, permission: Bundle['manifest']['permissions'][0]): Bundle {
    return {
      digest: 'a'.repeat(64),
      manifest: {
        id,
        author: 'fixture',
        version: '1.0.0',
        app: 'app.mjs',
        description: 'local',
        name: '引用',
        permissions: [permission],
        commands: [{ id: 'run', title: '查看目录' }],
        panels: [],
      },
    }
  }
  const apps = [
    app('a.ref', 'composer.write'),
    app('b.ref', 'composer.write'),
    app('c.ref', 'selection.read'),
    app('d.ref', 'activity.read'),
    app('e.ref', 'storage.local'),
  ]
  assert.deepEqual(
    draftApps(apps, trigger('@目录', 3)!).map((a) => a.detail),
    ['@a.ref', '@b.ref'],
  )
  assert.equal(draftApps(apps.slice(1), trigger('/ref', 4)!)[0]?.detail, '/ref')
  assert.deepEqual(draftApps(apps, trigger('/missing', 8)!), [])
})
test('replace exactly the current token and limit the entire UTF-8 draft', () => {
  const source = '前面 @refTail 保留'
  const shortcut = trigger(source, 6)!
  assert.deepEqual(replaceToken(source, shortcut, '🌿'), { text: '前面 🌿 保留', position: 5 })
  assert.throws(() => replaceToken(source, shortcut, '界'.repeat(10666)))
  for (const text of ['  ', 'x\0y']) assert.throws(() => replaceToken(source, shortcut, text))
  assert.deepEqual(replaceToken('A B', { from: 1, to: 1, kind: '/', query: '' }, 'C'), {
    text: 'AC B',
    position: 2,
  })
})
