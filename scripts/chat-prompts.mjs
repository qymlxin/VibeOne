import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { connect } from '../apps/runner/chat/host.ts'
import { runTurn } from '../apps/runner/chat/node.ts'
import { settings } from '../apps/runner/chat/settings.ts'

// A real node and two real Host endpoints. The only fake is the SDK factory.
// A claim, prompts and decisions must stay bound to this turn across replicas.
export async function verifyPrompts({ env, admin, peer, agent, command, send, page }) {
  const cfg = settings({ ...env, CHAT_INTERACTIVE: '1', CHAT_EDIT: '1' })
  const host = connect(cfg)
  const sid = await command({ type: 'session.create', title: '串行提问', agentIds: [agent] })
  const id = await send(sid, agent)
  const signal = AbortSignal.timeout(15000)
  const job = await host.poll(signal)
  assert.equal(job.id, id)
  assert.equal(job.engine, 'claude')
  const secret = 'private-' + randomUUID()
  const label = 'label-' + randomUUID()
  const custom = 'manual-' + randomUUID()
  const context = randomUUID()
  const choices = [
    { label, description: '选项内容', preview: secret },
    { label: 'other', description: '第二项' },
  ]
  const questions = [
    { header: 'A', question: '范围？', multiSelect: true, options: choices },
    { header: 'B', question: '补充？', multiSelect: false, options: choices },
  ]
  const calls = []
  let closed = false
  const providers = {
    codex() {
      throw Error('unexpected provider')
    },
    claude({ options, prompt }) {
      return {
        async *[Symbol.asyncIterator]() {
          assert.equal((await Array.fromAsync(prompt)).length, 1)
          yield { type: 'system', subtype: 'init', session_id: context }
          const ask = (tool, args) =>
            options.canUseTool(tool, args, {
              signal: options.abortController.signal,
              toolUseID: randomUUID(),
              requestId: randomUUID(),
            })
          const results = await Promise.all([
            ask('AskUserQuestion', { questions }),
            ask('Write', { file_path: join(env.CHAT_WORKSPACE, 'new.txt'), content: secret }),
            ask('Edit', {
              file_path: join(env.CHAT_WORKSPACE, 'README.md'),
              old_string: 'before',
              new_string: secret,
            }),
          ])
          calls.push(...results)
          yield {
            type: 'result',
            subtype: 'success',
            session_id: context,
            result: 'done',
            usage: { input_tokens: 14, output_tokens: 3 },
          }
        },
        close() {
          closed = true
        },
      }
    },
  }
  const inbox = async () => {
    const result = await fetch(peer + '/v1/projects/VO/resources/inbox/current', {
      signal,
      redirect: 'error',
      headers: { Origin: peer, Authorization: 'Bearer ' + admin },
    })
    assert.equal(result.status, 200)
    const raw = await result.text()
    for (const value of [secret, custom, env.CHAT_WORKSPACE, env.ANTHROPIC_API_KEY, env.CHAT_NODE])
      assert.ok(!raw.includes(value))
    return JSON.parse(raw)
  }
  const control = new AbortController()
  const running = runTurn(cfg, job, host, AbortSignal.any([control.signal, signal]), providers, 25)
  try {
    for (const tool of ['AskUserQuestion', 'Write', 'Edit']) {
      let pending
      while (!pending) {
        assert.ok(!closed, 'callback stream closed before ' + tool)
        const { items } = await inbox()
        assert.ok(items.length <= 1)
        if (items.length) pending = items[0]
        else await delay(20, undefined, { signal })
      }
      assert.equal(pending.turnId, id)
      assert.equal(pending.request.tool, tool)
      if (tool === 'Write') assert.equal(pending.request.path, 'new.txt')
      if (tool === 'Edit') assert.equal(pending.request.path, 'README.md')
      await command({
        type: 'turn.respond',
        id,
        requestId: pending.request.id,
        allow: tool !== 'Write',
        ...(tool === 'AskUserQuestion' ? { answers: [{ choices: [0, 1] }, { text: custom }] } : {}),
      })
    }
    await running
  } finally {
    control.abort()
    await running
  }
  assert.equal(closed, true)
  assert.deepEqual(
    calls.map((r) => r.behavior),
    ['allow', 'deny', 'allow'],
  )
  assert.deepEqual(
    { ...calls[0].updatedInput.answers },
    { '范围？': label + ', other', '补充？': custom },
  )
  assert.equal(calls[2].updatedInput.new_string, secret)
  const view = await page(sid)
  assert.equal(view.turns[0].status, 'succeeded')
  const history = JSON.stringify([view, await inbox()])
  for (const value of [secret, custom, label, context]) assert.ok(!history.includes(value))
  await command({ type: 'session.archive', id: sid, value: true })
}
