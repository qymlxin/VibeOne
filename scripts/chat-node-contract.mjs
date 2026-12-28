// Exercise the actual node protocol against disposable Hosts. Always inject
// both SDK factories, even when testing a single engine. No provider is called.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  statSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { verifyPrompts } from './chat-prompts.mjs'
import { imageFixture } from './chat-fixture.mjs'
import { connect } from '../apps/runner/chat/host.ts'
import { runTurn } from '../apps/runner/chat/node.ts'
import { settings } from '../apps/runner/chat/settings.ts'

const project = '/v1/projects/VO/'
const usage = { input_tokens: 15, output_tokens: 4 }

function doubles(privateValues) {
  const calls = []
  const hidden = 'simulated-private-event-' + randomUUID()
  privateValues.add(hidden)
  let mode = 'success'
  function opening(engine, home, resumed, readOnly) {
    const id = resumed ?? randomUUID()
    privateValues.add(id)
    const entry = { engine, home, id, resumed, readOnly, closed: false }
    calls.push(entry)
    return entry
  }
  function codex(client) {
    const open = (options, resumed) => {
      const record = opening(
        'codex',
        client.env.CODEX_HOME,
        resumed,
        options.sandboxMode === 'read-only' &&
          options.networkAccessEnabled === false &&
          !client.env.CHAT_NODE,
      )
      record.effort = options.modelReasoningEffort
      async function* stream(signal) {
        yield { type: 'thread.started', thread_id: record.id }
        yield { type: 'item.completed', item: { type: 'reasoning', id: 'r', text: hidden } }
        yield {
          type: 'item.completed',
          item: { type: 'todo_list', id: 'p', items: [{ text: hidden, completed: true }] },
        }
        if (mode === 'failure') {
          yield { type: 'turn.failed', error: { message: hidden } }
          return
        }
        if (mode === 'cancel') {
          yield {
            type: 'item.updated',
            item: { type: 'agent_message', id: 'm', phase: 'partial_answer', text: '正在检查' },
          }
          await delay(8000, undefined, { signal })
          throw new Error('expected cancellation')
        }
        yield {
          type: 'item.completed',
          item: {
            type: 'agent_message',
            id: 'm',
            phase: 'final_answer',
            text: 'Codex ' + client.apiKey,
          },
        }
        yield { type: 'turn.completed', usage }
      }
      return {
        async runStreamed(prompt, { signal }) {
          if (Array.isArray(prompt)) {
            assert.equal(prompt[0].type, 'text')
            record.files = prompt.slice(1).map((part) => {
              assert.equal(part.type, 'local_image')
              assert.ok(part.path.startsWith(record.home + '/vo-input-'))
              assert.equal(statSync(part.path).mode & 0o777, 0o600)
              assert.equal(readFileSync(part.path, 'base64'), imageFixture)
              return part.path
            })
          }
          return { events: stream(signal) }
        },
      }
    }
    return {
      startThread: (options) => open(options),
      resumeThread: (id, options) => open(options, id),
    }
  }
  function claude({ options, prompt }) {
    const record = opening(
      'claude',
      options.env.HOME,
      options.resume,
      options.tools.join(',') === 'Read,Glob,Grep' && !options.env.CHAT_NODE,
    )
    record.effort = options.effort
    return {
      close() {
        record.closed = true
      },
      async *[Symbol.asyncIterator]() {
        if (typeof prompt !== 'string') {
          const items = await Array.fromAsync(prompt)
          assert.equal(items.length, 1)
          const blocks = items[0].message.content
          assert.equal(blocks[0].type, 'text')
          record.images = blocks.slice(1).map((b) => b.source)
          assert.deepEqual(record.images, [
            { type: 'base64', media_type: 'image/jpeg', data: imageFixture },
          ])
        }
        yield { type: 'system', subtype: 'init', session_id: record.id }
        yield {
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', id: hidden, name: 'Read', input: { file_path: hidden } }],
          },
        }
        yield {
          type: 'user',
          parent_tool_use_id: null,
          message: { content: [{ type: 'tool_result', tool_use_id: hidden, content: hidden }] },
        }
        yield {
          type: 'result',
          subtype: 'success',
          session_id: record.id,
          result: 'Claude ' + options.env.ANTHROPIC_API_KEY,
          usage,
        }
      },
    }
  }
  return {
    providers: Object.freeze({ codex, claude }),
    calls,
    select(next) {
      mode = next
    },
  }
}

export async function verifyNode({ origin, peer, admin, viewer, node, kind }) {
  assert.ok(kind === 'local' || kind === 'server')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vibeone-node-contract-')))
  try {
    const work = join(dir, 'work')
    execFileSync('git', ['init', '--quiet', '--template=', work], {
      cwd: dir,
      stdio: 'pipe',
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
    })
    writeFileSync(join(work, 'README.md'), 'Synthetic node fixture\n')
    const env = {
      CHAT_ORIGIN: origin,
      CHAT_PROJECT: 'VO',
      CHAT_INSTANCE: 'lab',
      CHAT_NODE: node,
      CHAT_STATE: join(dir, 'state'),
      CHAT_WORKSPACE: work,
      OPENAI_API_KEY: 'fake-codex-' + randomUUID(),
      ANTHROPIC_API_KEY: 'fake-claude-' + randomUUID(),
    }
    const privateValues = new Set([node, admin, viewer, env.OPENAI_API_KEY, env.ANTHROPIC_API_KEY])
    const fake = doubles(privateValues)
    async function api(path, body) {
      const headers = { Origin: peer, Authorization: 'Bearer ' + (body ? admin : viewer) }
      if (body) {
        headers['Content-Type'] = 'application/json'
        headers['Idempotency-Key'] = randomUUID()
      }
      const response = await fetch(peer + project + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      assert.equal(response.status, 200, 'HTTP request failed at ' + path)
      const raw = await response.text()
      for (const value of privateValues)
        assert.ok(!raw.includes(value), 'sensitive node data exposed by ' + path)
      return JSON.parse(raw)
    }
    const command = async (body) => (await api('commands', body)).id
    const page = (id) => api('sessions/' + id)
    const send = (id, agentId = 'steward') =>
      command({ type: 'turn.send', id, agentId, text: '演练检查' })
    // Keep one canonical origin in node-owned metadata. The other HTTP
    // replica accepts user commands and observes progress from shared storage.
    const fresh = () => {
      const cfg = settings(env)
      return { cfg, host: connect(cfg) }
    }
    const initial = await api('space')
    assert.ok(initial.sessions.every((s) => !s.active && !s.queued))
    const claude =
      initial.agents.find((a) => a.engine === 'claude')?.id ??
      (await command({
        type: 'agent.create',
        name: '节点演练',
        role: 'Reviewer',
        engine: 'claude',
      }))
    const group = await command({
      type: 'session.create',
      title: '执行节点 · 协作',
      agentIds: ['steward', claude],
    })
    const personal = await command({
      type: 'session.create',
      title: '执行节点 · 单人',
      agentIds: ['steward'],
    })

    async function execute(session, id, mode = 'success') {
      fake.select(mode)
      const { cfg, host } = fresh()
      const signal = AbortSignal.timeout(12000)
      const job = await host.poll(signal)
      assert.ok(job && job.id === id && job.sessionId === session, 'unexpected claim')
      privateValues.add(job.lease)
      const before = fake.calls.length
      const state =
        mode === 'missing' ? settings({ ...env, CHAT_STATE: join(dir, 'empty-state') }) : cfg
      const running = runTurn(state, job, host, signal, fake.providers, 15)
      if (mode === 'cancel') {
        try {
          const deadline = Date.now() + 5000
          for (;;) {
            const progress = (await page(session)).turns.find((item) => item.id === id)
            if (progress?.answer === '正在检查') {
              assert.equal(progress.status, 'running')
              break
            }
            assert.ok(Date.now() < deadline, 'missing partial answer')
            await delay(20)
          }
          await command({ type: 'turn.cancel', id })
        } finally {
          await running
        }
      } else await running
      const view = await page(session)
      const turn = view.turns.find((item) => item.id === id)
      assert.ok(turn && !view.session.active)
      assert.equal(fake.calls.length - before, mode === 'missing' ? 0 : 1)
      const record = fake.calls[before]
      if (record) assert.ok(record.engine === job.engine && record.readOnly)
      if (mode === 'success') {
        assert.equal(turn.status, 'succeeded')
        assert.equal(turn.answer, (job.engine === 'codex' ? 'Codex' : 'Claude') + ' [redacted]')
        assert.deepEqual(turn.usage, { input: 15, output: 4 })
        assert.ok(turn.steps.some((s) => s.kind === (job.engine === 'codex' ? 'plan' : 'tool')))
        if (job.engine === 'claude')
          assert.deepEqual(
            turn.steps.filter((s) => s.kind === 'tool'),
            [{ kind: 'tool', text: '读取文件已完成' }],
          )
      } else {
        assert.equal(turn.status, mode === 'cancel' ? 'cancelled' : 'failed')
        assert.equal(
          turn.error,
          { cancel: 'cancelled', failure: 'sdk_error', missing: 'context_error' }[mode],
        )
        assert.equal(view.session.paused, true)
      }
      return record
    }

    const steward = await execute(group, await send(group))
    const teammate = await execute(group, await send(group, claude))
    const solo = await execute(personal, await send(personal))
    assert.ok([steward, teammate, solo].every((c) => c.resumed === undefined))
    assert.equal(new Set([steward.home, teammate.home, solo.home]).size, 3)
    for (const [agentId, prior] of [
      ['steward', steward],
      [claude, teammate],
    ]) {
      const next = await execute(group, await send(group, agentId))
      assert.ok(next.resumed === prior.id && next.home === prior.home, 'incorrect SDK continuation')
    }
    assert.ok(!steward.effort && !teammate.effort)
    for (const [agentId, effort] of [
      ['steward', 'high'],
      [claude, 'low'],
    ]) {
      const next = await execute(
        group,
        await command({
          type: 'turn.dispatch',
          id: group,
          agentIds: [agentId],
          text: '检查强度',
          effort,
        }),
      )
      assert.equal(next.effort, effort)
    }
    privateValues.add(imageFixture)
    const picture = (agentId) =>
      command({
        type: 'turn.dispatch',
        id: group,
        agentIds: [agentId],
        text: '查看测试色块',
        images: [imageFixture],
      })
    const codexImage = await execute(group, await picture('steward'))
    assert.equal(codexImage.files.length, 1)
    assert.ok(!existsSync(codexImage.files[0]))
    const claudeImage = await execute(group, await picture(claude))
    assert.equal(claudeImage.images.length, 1)
    const failed = await picture('steward')
    const held = await send(group)
    const failure = await execute(group, failed, 'failure')
    assert.ok(!existsSync(failure.files[0]))
    assert.ok((await fresh().host.poll(AbortSignal.timeout(8000))) === null)
    await command({ type: 'session.pause', id: group, value: false })
    const resumed = await execute(group, held)
    assert.ok(resumed.resumed === steward.id)
    const cancelled = await execute(group, await picture('steward'), 'cancel')
    assert.ok(!existsSync(cancelled.files[0]))
    await execute(personal, await send(personal), 'missing')
    assert.ok(fake.calls.filter((c) => c.engine === 'claude').every((c) => c.closed))
    for (const id of [group, personal]) await command({ type: 'session.archive', id, value: true })
    assert.ok((await fresh().host.poll(AbortSignal.timeout(8000))) === null)
    await verifyPrompts({ env, admin, peer, agent: claude, command, send, page })
    const final = await api('space')
    assert.ok(final.sessions.every((s) => s.archived && !s.active && s.queued === 0))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
