import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AppRuntime } from '../packages/plugin-sdk/src/app.ts'
import definition from '../examples/chat-plugins/references/app.mjs'

const metadata = JSON.parse(
  readFileSync(new URL('../examples/chat-plugins/references/plugin.json', import.meta.url), 'utf8'),
)
const file = (path, body = 'Safe text') => {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
  return { name: path.split('/').at(-1), webkitRelativePath: path, size: bytes.length, bytes }
}

async function fixture(t) {
  const previous = globalThis.FileReader
  const reads = []
  globalThis.FileReader = class {
    readAsArrayBuffer(item) {
      this.result = item.bytes.buffer
      reads.push({ path: item.webkitRelativePath, reader: this, complete: this.onload })
    }
    abort() {
      this.aborted = true
    }
  }
  t.after(() => {
    if (previous) globalThis.FileReader = previous
    else delete globalThis.FileReader
  })
  const runtime = new AppRuntime()
  const inserted = []
  const host = { draft: '' }
  const registration = await runtime.prepare(
    { pluginId: metadata.id, generation: 1, version: metadata.version },
    definition,
    {
      ui: {
        element: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
        refresh: () => {},
      },
      workbench: {
        snapshot() {
          throw Error('Unexpected workspace access')
        },
        subscribe() {
          throw Error('Unexpected subscription')
        },
      },
      composer: {
        insertText(text) {
          if (Buffer.byteLength(host.draft + '\n' + text) > 32000) throw Error('Draft full')
          inserted.push(text)
        },
      },
      invokeWorker() {
        throw Error('Unexpected worker invocation')
      },
    },
    [
      ...metadata.commands.map((c) => ({ id: c.id, kind: 'app.command' })),
      ...metadata.panels.map((p) => ({ id: p.id, kind: 'app.panel' })),
    ],
  )
  runtime.publish(registration)
  const dispose = () => runtime.unload(metadata.id)
  t.after(dispose)
  const render = () => registration.panels.get('detail')({})
  const run = registration.commands.get('run')
  function visit(node) {
    return node?.tag ? [node, ...node.children.flatMap(visit)] : []
  }
  function find(name) {
    return visit(render()).find(
      (v) => v.props['aria-label'] === name || (v.tag === 'button' && v.children[0] === name),
    )
  }
  function choose(files, directory = false) {
    const input = { files, value: 'temporary' }
    find(directory ? '选择文件夹' : '选择文件').props.onChange({ currentTarget: input })
    assert.equal(input.value, '')
  }
  function preview(path) {
    find('预览 ' + path).props.onClick()
  }
  return {
    host,
    reads,
    find,
    run,
    render,
    choose,
    preview,
    dispose,
    inserted,
    close: () => runtime.emit('chat.commands.closed', null),
  }
}

test('picker filters metadata before reading and strips the chosen root', async (t) => {
  const { find, choose, reads, preview, run, inserted } = await fixture(t)
  assert.deepEqual(metadata.permissions, ['composer.write'])
  assert.equal(find('选择文件夹').props.webkitdirectory, '')
  assert.equal(find('选择文件').props.multiple, true)
  const unsafe = [
    'root/.git/a.md',
    'root/.env.txt',
    'root/.hidden.md',
    'root/private/key.txt',
    'root/secrets/s.json',
    'root/credentials.json',
    'root/passwd.yaml',
    'root/auth.token.txt',
    'root/cert.pem.txt',
    'root/a/../outside.md',
    'root/C:/keys.txt',
    'C:/users/path.md',
    '/path/readme.md',
    'root/abc\\def.txt',
    'root/node_modules/pkg.ts',
    'root/foo.png',
    'root/evil\u202efile.txt',
    'root//name.md',
  ]
  choose(
    [
      ...unsafe.map((s) => file(s)),
      file('root/empty.txt', ''),
      file('root/large.txt', 'a'.repeat(131073)),
      file('root/docs/intro.md'),
      file('root/src/main.ts'),
    ],
    true,
  )
  assert.equal(reads.length, 0)
  for (const item of unsafe)
    assert.equal(find('预览 ' + item.split('/').slice(1).join('/')), undefined)
  assert.equal(find('预览 large.txt'), undefined)
  assert.equal(find('预览 empty.txt'), undefined)
  assert.ok(find('预览 docs/intro.md'))
  find('搜索相对路径').props.onChange({ currentTarget: { value: 'SRC/main' } })
  assert.equal(find('预览 docs/intro.md'), undefined)
  assert.equal(reads.length, 0)
  preview('src/main.ts')
  assert.equal(reads.length, 1)
  reads[0].complete()
  assert.deepEqual(inserted, [])
  run()
  assert.deepEqual(inserted, ['Safe text'])
  assert.equal(find('引用预览'), undefined)
  assert.equal(find('搜索相对路径'), undefined)
  assert.throws(run)
})
test('choose one file, crop or edit the preview, and enforce the final draft limit', async (t) => {
  const { choose, reads, preview, find, run, inserted, host } = await fixture(t)
  choose([file('a.txt', 'first\r\nsecond\r\nthird'), file('b.md')])
  preview('a.txt')
  reads[0].complete()
  assert.equal(find('引用预览').props.value, 'first\nsecond\nthird')
  find('引用预览').props.onSelect({ currentTarget: { selectionStart: 6, selectionEnd: 12 } })
  find('仅保留选区').props.onClick()
  assert.equal(find('引用预览').props.value, 'second')
  find('还原').props.onClick()
  assert.ok(find('引用预览').props.value.includes('first'))
  find('引用预览').props.onChange({ currentTarget: { value: '最终片段' } })
  assert.deepEqual(inserted, [])
  run()
  assert.deepEqual(inserted, ['最终片段'])
  choose([file('a.txt', '测'.repeat(10667))])
  preview('a.txt')
  reads[1].complete()
  assert.throws(run, /32,000/)
  assert.equal(find('引用预览').props.value.length, 10667)
  choose([file('b.txt')])
  preview('b.txt')
  reads[2].complete()
  host.draft = 'z'.repeat(32000)
  assert.throws(run, /Draft full/)
  assert.equal(find('引用预览').props.value, 'Safe text')
  assert.equal(inserted.length, 1)
  host.draft = 'z'.repeat(31998)
  find('引用预览').props.onChange({ currentTarget: { value: 'x' } })
  run()
  assert.equal(find('引用预览'), undefined)
  assert.deepEqual(inserted, ['最终片段', 'x'])
})
test('invalid UTF-8, binary text, blank files and obvious sensitive data never enter the draft', async (t) => {
  const { choose, preview, reads, run, find, inserted } = await fixture(t)
  for (const body of [
    new Uint8Array([0xc3, 0x28]),
    'a\0b',
    'x\u001b',
    '   ',
    '-----BEGIN PRIVATE KEY-----',
    'api_key=example',
  ]) {
    choose([file('snippet.txt', body)])
    preview('snippet.txt')
    reads.at(-1).complete()
    assert.equal(find('引用预览'), undefined)
    assert.throws(run)
  }
  choose([file('path.txt')])
  preview('path.txt')
  reads.at(-1).reader.onerror()
  assert.throws(run)
  assert.deepEqual(inserted, [])
})
test('close, replacement and disposal release pending files and ignore late events', async (t) => {
  const { choose, preview, reads, run, find, render, inserted, close, dispose } = await fixture(t)
  choose([file('old.txt')])
  const stale = find('预览 old.txt').props.onClick
  preview('old.txt')
  choose([file('fresh.txt')])
  assert.ok(reads[0].reader.aborted)
  stale()
  reads[0].complete()
  assert.equal(reads.length, 1)
  assert.equal(find('引用预览'), undefined)
  preview('fresh.txt')
  close()
  assert.ok(reads[1].reader.aborted)
  reads[1].complete()
  assert.equal(find('引用预览'), undefined)
  assert.throws(run)
  choose([file('last.txt')])
  preview('last.txt')
  await dispose()
  assert.ok(reads[2].reader.aborted)
  reads[2].complete()
  assert.equal(render(), null)
  assert.throws(run)
  assert.equal(inserted.length, 0)
})
test('large and ambiguous selections stay bounded', async (t) => {
  const { choose, reads, find } = await fixture(t)
  choose(Array.from({ length: 2049 }, () => file('same.md')))
  assert.equal(find('搜索相对路径'), undefined)
  choose([file('same.md'), file('same.md')])
  assert.equal(find('预览 same.md'), undefined)
  choose(Array.from({ length: 61 }, (_, i) => file(String(i).padStart(2, '0') + '.md')))
  assert.equal(find('预览 60.md'), undefined)
  find('搜索相对路径').props.onChange({ currentTarget: { value: '60' } })
  assert.ok(find('预览 60.md'))
  assert.equal(reads.length, 0)
})

test('folder lists include only the current safe names and require review without opening contents', async (t) => {
  const { find, reads, choose, run, inserted, close } = await fixture(t)
  choose(
    [
      'root/doc/draft.md',
      'root/doc/api/changelog.md',
      'root/doc/secrets/test.md',
      'root/lib/other.md',
      'root/notes.txt',
    ].map((p) => file(p, 'unread')),
    true,
  )
  find('浏览目录').props.onClick()
  assert.ok(find('进入目录 doc/'))
  assert.equal(find('预览 doc/draft.md'), undefined)
  find('进入目录 doc/').props.onClick()
  assert.ok(find('预览 doc/draft.md'))
  assert.equal(find('进入目录 doc/secrets/'), undefined)
  find('进入目录 doc/api/').props.onClick()
  assert.ok(find('预览 doc/api/changelog.md'))
  find('返回上级').props.onClick()
  find('搜索相对路径').props.onChange({ currentTarget: { value: 'drft' } })
  assert.ok(find('预览 doc/draft.md'))
  assert.equal(find('预览本层清单').props.disabled, true)
  find('搜索相对路径').props.onChange({ currentTarget: { value: '' } })
  find('预览本层清单').props.onClick()
  assert.equal(find('引用预览').props.value, '本层可见条目（只含名称）\napi/\ndraft.md')
  assert.equal(reads.length, 0)
  assert.deepEqual(inserted, [])
  run()
  assert.deepEqual(inserted, ['本层可见条目（只含名称）\napi/\ndraft.md'])
  close()
  assert.equal(find('浏览目录'), undefined)
})

test('large lists report omissions and do not expose the chosen root', async (t) => {
  const { find, choose, reads } = await fixture(t)
  choose(
    Array.from({ length: 71 }, (_, i) => file('root/' + i + '.ts')),
    true,
  )
  find('浏览目录').props.onClick()
  find('预览本层清单').props.onClick()
  const text = find('引用预览').props.value
  assert.match(text, /省略 11 项/)
  assert.doesNotMatch(text, /root/)
  assert.equal(reads.length, 0)
})
