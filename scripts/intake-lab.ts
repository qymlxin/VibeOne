// Disposable HTTPS receiver and host. Use only synthetic intake and loopback sockets.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as tlsServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as tls from 'node:tls'
import { connectionInventory } from '../apps/server/connections.ts'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { templateFor } from '../packages/contracts/catalog.ts'
import { draft, makePlan } from '../packages/contracts/connections.ts'
import {
  intakeDraftRequest,
  intakeDraftResponse,
  type ReviewedDraft,
} from '../packages/contracts/intake-drafts.ts'
import type { Command } from '../packages/contracts/commands.ts'
import type { Detail, Workspace } from '../packages/contracts/views.ts'
import { intakeRequested } from '../packages/plugin-sdk/src/index.ts'
import { activateChanges, planChanges } from './connection-changes.ts'
import { client } from './partner-lab.ts'

const host = '127.0.0.1'
const original = [
  'PRIVATE_USER_701\r\nA store manager needs a CSV export.\r\nPRIVATE_TEL_703',
  'Include refundsPRIVATE_LOG_702 as negative amounts.',
]
// Independently specify the expected wire text and derive offsets on the unchanged originals.
const messages = [
  '〔已省略〕A store manager needs a CSV export.〔已省略〕',
  'Include refunds〔已省略〕 as negative amounts.',
]
const excerpts = {
  ranges: [
    [{ start: original[0]!.indexOf('A store'), end: original[0]!.lastIndexOf('\r') }],
    [
      { start: 0, end: original[1]!.indexOf('PRIVATE') },
      { start: original[1]!.indexOf(' as negative'), end: original[1]!.length },
    ],
  ],
  sha256: createHash('sha256').update(JSON.stringify(messages)).digest('hex'),
}
const suggestion = {
  title: 'Store export',
  description: 'Export monthly billing statements.',
  criteria: ['Only the current store is included.', 'Refunds have negative amounts.'],
  questions: [],
}
let stage = 'creating the disposable certificate with OpenSSL'
function service(root: string, token: string) {
  const key = join(root, 'private.pem'),
    cert = join(root, 'public.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      key,
      '-out',
      cert,
      '-days',
      '1',
      '-subj',
      '/CN=VibeOne Intake Lab',
      '-addext',
      'subjectAltName=IP:' + host,
    ],
    { stdio: 'pipe', timeout: 15000 },
  )
  const trust = readFileSync(cert)
  const received: string[] = []
  let invalid = false
  const server = tlsServer({ key: readFileSync(key), cert: trust }, async (req, res) => {
    try {
      assert.equal(req.method, 'POST')
      assert.equal(req.url, '/v1/draft')
      assert.equal(req.headers.authorization, 'Bearer ' + token)
      assert.equal(req.headers['content-type'], 'application/json')
      req.setEncoding('utf8')
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        assert.ok(raw.length < 1024)
      }
      assert.doesNotMatch(
        raw,
        /PRIVATE_|Hidden sender|Hidden source|helpdesk\.example|ranges|sha256/,
      )
      const { format, request, messages: bodies } = intakeDraftRequest.parse(JSON.parse(raw))
      assert.deepEqual(bodies, messages)
      received.push(request)
      if (received.length === 1) {
        res.writeHead(307, { location: '/must-not-follow' }).end()
        return
      }
      const response = intakeDraftResponse.parse({
        format,
        request: received.length === 2 ? randomUUID() : request,
        draft: suggestion,
        references: [[1], [1, 2]],
      })
      res
        .writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        .end(JSON.stringify(response))
    } catch {
      invalid = true
      res.writeHead(400).end()
    }
  })
  return { server, trust, received, valid: () => !invalid }
}
async function exercise(root: string) {
  const token = randomBytes(32).toString('base64url')
  const { server, trust, received, valid } = service(root, token)
  try {
    server.listen(0, host)
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const url = 'https://' + host + ':' + address.port + '/v1/draft'
    stage = 'checking certificate verification on loopback'
    await assert.rejects(
      fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' }),
      (error: unknown) =>
        error instanceof Error &&
        error.cause instanceof Error &&
        'code' in error.cause &&
        error.cause.code === 'DEPTH_ZERO_SELF_SIGNED_CERT',
    )
    stage =
      'checking Node TLS trust support (tls.setDefaultCACertificates, available in Node 22.19+ and current LTS releases)'
    tls.setDefaultCACertificates([trust])
    stage = 'applying the approved connection to a fresh instance'
    const directory = join(root, 'company')
    const paths = initialize({
      directory,
      project: 'TEAM',
      name: 'Team',
      owner: 'Operator',
      intake: true,
    })
    const active = () => fromFile(paths.config, paths.secrets)
    const row = draft(templateFor('bot')!, { provider: 'enterprise', url })
    const from = join(root, 'plan.json')
    writeFileSync(from, JSON.stringify(makePlan(connectionInventory(active().projects[0]!), [row])))
    const preview = planChanges(directory, { from })
    assert.deepEqual(preview.destinations, [{ key: 'bot', destination: url }])
    assert.equal(preview.missing.length, 1)
    writeFileSync(join(paths.secrets, preview.missing[0]!), token, { mode: 0o600, flag: 'wx' })
    activateChanges(directory, { from }, preview.approval)
    const config = active(),
      user = config.secret(config.users[0]!.key!)
    const intake = config.secret(config.projects[0]!.intakeKey!)
    async function session<T>(test: (call: ReturnType<typeof client>, store: Store) => Promise<T>) {
      const store = new Store(join(paths.data, 'delivery.sqlite'))
      try {
        const app = await createServer({
          config: active(),
          store,
          origin: 'http://' + host,
          background: false,
        })
        try {
          const endpoint = await app.listen({ host, port: 0 })
          return await test(client(Number(new URL(endpoint).port)), store)
        } finally {
          await app.close()
        }
      } finally {
        store.close()
      }
    }
    const api = '/api/projects/TEAM/'
    const accepted = await session(async (call, store) => {
      stage = 'importing business messages without invoking the receiver'
      const items: string[] = []
      for (const text of original) {
        const event = intakeRequested(
          {
            source: 'urn:lab:intake',
            id: randomUUID(),
            time: new Date().toISOString(),
            subject: 'support/1',
          },
          {
            author: 'Hidden sender',
            text,
            origin: 'Hidden source',
            url: 'https://helpdesk.example/ticket/1',
          },
        )
        const result = await call<{ id: string }>('/api/hooks/TEAM/intake', intake, event, {
          headers: { 'content-type': 'application/cloudevents+json' },
        })
        items.push(result.id)
      }
      const ws = await call<Workspace>(api + 'workspace', user)
      assert.equal(ws.draftTarget?.origin, new URL(url).origin)
      const input = {
        items,
        versions: [1, 1],
        excerpts,
        target: ws.draftTarget!.revision,
        request: randomUUID(),
      }
      stage = 'rejecting stale targets and mismatched previews without a TLS call'
      await call(api + 'draft', user, { ...input, target: '0'.repeat(64) }, { expected: 409 })
      await call(
        api + 'draft',
        user,
        { ...input, excerpts: { ...excerpts, sha256: '0'.repeat(64) } },
        { expected: 409 },
      )
      assert.equal(store.count('TEAM', 'intakeDraft'), 0)
      assert.deepEqual(received, [])
      stage = 'rejecting redirects and mismatched acknowledgements over TLS'
      for (const label of ['redirect', 'mismatch']) {
        const failed = { ...input, request: randomUUID() }
        await call(api + 'draft', user, failed, { expected: 502 })
        await call(api + 'draft', user, failed, { expected: 409 })
        assert.equal(received.at(-1), failed.request, label)
        assert.ok(valid())
      }
      stage = 'checking the authenticated payload and the accepted response'
      const response = await call<ReviewedDraft>(api + 'draft', user, input)
      assert.deepEqual(response.receipt.references, [[1], [1, 2]])
      assert.equal(response.receipt.request, input.request)
      assert.deepEqual(response.receipt.excerpts, excerpts)
      assert.doesNotMatch(
        JSON.stringify(store.get('TEAM', 'intakeDraft', input.request)),
        /PRIVATE_/,
      )
      assert.doesNotMatch(JSON.stringify(store.history('TEAM')), /PRIVATE_|CSV export/)
      assert.equal(store.count('TEAM', 'run'), 0)
      assert.equal(store.count('TEAM', 'requirement'), 0)
      return { input, response }
    })
    stage = 'recovering after restart'
    await session(async (call, store) => {
      const { input, response } = accepted
      assert.deepEqual(await call(api + 'draft', user, input), response)
      await call(api + 'draft', user, { ...input, excerpts: undefined }, { expected: 409 })
      assert.equal(received.length, 3)
      assert.deepEqual(
        store
          .list('TEAM', 'intake')
          .map((row) => row.text)
          .sort(),
        [...original].sort(),
      )
      stage = 'adopting a human edit'
      const value = {
        description: response.description,
        criteria: response.criteria,
        title: 'Monthly store billing report',
        priority: 1 as const,
        owner: 'owner',
      }
      const created = await call<{ id: string }>(
        api + 'commands',
        user,
        {
          type: 'requirement.create',
          draft: input.request,
          items: input.items,
          questions: response.questions,
          value,
        } satisfies Command,
        { headers: { 'idempotency-key': randomUUID() } },
      )
      const detail = await call<Detail>(api + 'requirements/' + created.id, user)
      assert.equal(detail.item.title, value.title)
      assert.equal(detail.intakeDraft, input.request)
      const record = await call<{ draft: ReviewedDraft; entries: { text: string }[] }>(
        api + 'drafts/' + input.request,
        user,
      )
      assert.deepEqual(record.draft, response)
      assert.deepEqual(
        record.entries.map((e) => e.text),
        original,
      )
      assert.equal(store.count('TEAM', 'run'), 0)
      assert.equal(received.length, 3)
      assert.ok(valid())
    })
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
const root = mkdtempSync(join(tmpdir(), 'vo-intake-'))
try {
  await exercise(root)
  console.log(
    'PASS · loopback TLS · reviewed host activation · two CloudEvents · exact excerpt payload without private markers · redirect and mismatched response rejected · restart without resend · human adoption · zero runs',
  )
} catch {
  console.error('Intake rehearsal failed while ' + stage)
  process.exitCode = 1
} finally {
  rmSync(root, { recursive: true, force: true })
}
