import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once, EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { terminalTools } from '../tools/pty.mjs'
import { identify } from '../tools/roots.mjs'

// A disposable executable lets these tests exercise the pipe protocol, process
// limits and teardown without opening a user's shell or requiring a Rust build.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vo-pty-test '))
  const root = identify(dir)
  const binary = join(dir, 'fixture.cjs')
  writeFileSync(
    binary,
    `#!${process.execPath}
const {createInterface} = require('node:readline')
const args = process.argv.slice(2)
if (JSON.stringify(args) !== JSON.stringify(${JSON.stringify(['terminal', root.path, root.dev, root.ino])}) ||
    process.cwd() !== '/' || Object.keys(process.env).some(k => /^(CHAT_|VO_|OPENAI_|ANTHROPIC_|HOME$|USER$)/.test(k))) process.exit(2)
const send = value => console.log(JSON.stringify(value))
createInterface({input:process.stdin}).on('line', line => {
  const req = JSON.parse(line)
  if(req.type === 'open' && req.cols !== 999) {
    process.stdout.write('{"type":')
    console.log('"ready","name":"bash"}')
  } else if(req.type === 'resize') {
    send({type:'data',data:[req.cols, req.rows]})
  } else if(req.type === 'input') {
    if(req.data === 'broken') return process.stdout.write('x'.repeat(20000))
    if(req.data === 'bad-byte') return send({type:'data',data:[-1]})
    for(const byte of Buffer.from(req.data)) send({type:'data',data:[byte]})
    send({type:'exit',code:7})
  } else if(req.type === 'close') process.exit(0)
})
`,
    { mode: 0o700 },
  )
  const events = new EventEmitter()
  const frames = []
  const tools = terminalTools({
    binary,
    emit(channel, event) {
      frames.push({ channel, event })
      events.emit(event.type, event)
    },
  })
  t.after(async () => {
    await tools.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const args = () => ({
    id: randomUUID(),
    events: { id: randomUUID() },
    cwd: root.id,
    cols: 80,
    rows: 24,
  })
  return { tools, root, events, frames, args }
}

const options = { skip: process.platform === 'win32', timeout: 10000 }

test(
  'PTY channels preserve byte order and reject duplicate or cross-root commands',
  options,
  async (t) => {
    const { tools, root, events, frames, args } = fixture(t)
    const first = args()
    const { id } = first
    const open = (a) => tools.invoke('terminal_open', a, root)
    await assert.rejects(open({ ...first, cwd: root.path }))
    await assert.rejects(open({ ...first, events: { id: 'arbitrary-topic' } }))
    await assert.rejects(open({ ...first, cols: 0 }))
    assert.equal(await open(first), 'bash')
    await assert.rejects(open(first))
    await assert.rejects(open({ ...args(), events: first.events }))
    await assert.rejects(tools.invoke('terminal_write', { id, data: 'x' }, { ...root, ino: '1' }))
    await assert.rejects(tools.invoke('terminal_write', { id, data: '界'.repeat(5462) }, root))
    await assert.rejects(tools.invoke('terminal_write', { id, data: '\ud800' }, root))
    await assert.rejects(tools.invoke('terminal_resize', { id, cols: 80, rows: 501 }, root))
    await assert.rejects(tools.invoke('execute', { id }, root))
    const exit = once(events, 'exit')
    await tools.invoke('terminal_resize', { id, cols: 100, rows: 40 }, root)
    await tools.invoke('terminal_write', { id, data: '中文\x03' }, root)
    assert.deepEqual(await exit, [{ type: 'exit', code: 7 }])
    assert(frames.every((f) => f.channel === first.events.id))
    const bytes = frames.slice(0, -1).flatMap(({ event }) => [...event.data])
    assert.deepEqual(bytes, [100, 40, ...Buffer.from('中文\x03')])
    await assert.rejects(tools.invoke('terminal_write', { id, data: 'stale' }, root))
    await tools.invoke('terminal_close', { id }, root)
  },
)

test(
  'disable tears down pending and live children and allows a later activation',
  options,
  async (t) => {
    const { tools, root, frames, args } = fixture(t)
    const first = args()
    await tools.invoke('terminal_open', first, root)
    const waiting = Array.from({ length: 7 }, () =>
      assert.rejects(tools.invoke('terminal_open', { ...args(), cols: 999 }, root)),
    )
    await assert.rejects(tools.invoke('terminal_open', args(), root), /8/)
    await tools.close()
    await Promise.all(waiting)
    assert.equal(frames.length, 0)
    assert.equal(await tools.invoke('terminal_open', first, root), 'bash')
    await tools.invoke('terminal_close', { id: first.id }, root)
    await tools.close()
    assert.equal(frames.length, 0)
  },
)

test(
  'oversized frames, invalid terminal bytes and missing executables fail closed',
  options,
  async (t) => {
    const { tools, root, events, frames, args } = fixture(t)
    for (const data of ['broken', 'bad-byte']) {
      const request = args()
      await tools.invoke('terminal_open', request, root)
      const exit = once(events, 'exit')
      await tools.invoke('terminal_write', { id: request.id, data }, root)
      assert.deepEqual(await exit, [{ type: 'exit', code: 1 }])
      await tools.close()
    }
    assert.equal(frames.length, 2)
    const missing = terminalTools({ binary: join(root.path, 'missing'), emit: () => assert.fail() })
    await assert.rejects(missing.invoke('terminal_open', args(), root))
    await missing.close()
  },
)
