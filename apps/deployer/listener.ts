import { createServer, type IncomingMessage } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { validDigest } from '../../packages/contracts/images.ts'
import type { RuntimeReading } from '../../packages/contracts/runtime.ts'
import { once } from 'node:events'
import { delivery } from './delivery.ts'
import { Conflict, type Entry, type Journal } from './journal.ts'
import type { Destination, Secrets } from './settings.ts'

function status(entry: Entry) {
  return [entry.job.attempt, entry.job.action, entry.state].join(' ')
}
async function body(req: IncomingMessage) {
  const parts: Buffer[] = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > 16384) throw Error('Too large')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}
export async function listen(
  spec: Destination,
  secrets: Secrets,
  journal: Journal,
  log: (message: string) => void = console.info,
) {
  return serveReceiver(spec.port, delivery(spec, secrets, journal), log)
}
type Reader = {
  secrets: Secrets
  read: (candidate: string | undefined, signal: AbortSignal) => Promise<RuntimeReading>
}
function hash(value: string) {
  return createHash('sha256').update(value).digest()
}
export async function serveReceiver(
  port: number,
  engine: Pick<ReturnType<typeof delivery>, 'accept'>,
  log: (message: string) => void = console.info,
  reader?: Reader,
) {
  let inspecting = false
  const running = new Set<Promise<unknown>>()
  const signal = new AbortController()
  const server = createServer(
    { headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 2000, maxHeaderSize: 8192 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      if (req.method === 'GET' && req.url === '/readyz') {
        res.writeHead(signal.signal.aborted ? 503 : 200).end()
        return
      }
      if (reader && req.method === 'GET' && req.url?.split('?')[0] === '/status') {
        try {
          if (
            !timingSafeEqual(
              hash(req.headers.authorization ?? ''),
              hash('Bearer ' + reader.secrets().token),
            )
          )
            return res.writeHead(401).end()
          const url = new URL(req.url, 'http://localhost')
          const candidate = url.searchParams.get('candidate') ?? undefined
          if (
            url.hash ||
            url.searchParams.size > (candidate === undefined ? 0 : 1) ||
            (candidate !== undefined && !validDigest(candidate))
          )
            return res.writeHead(400).end()
          if (inspecting || signal.signal.aborted) return res.writeHead(503).end()
          inspecting = true
          const disconnected = new AbortController()
          const cancel = () => disconnected.abort()
          res.once('close', cancel)
          let inspection: Promise<RuntimeReading> | undefined
          try {
            const scope = AbortSignal.any([signal.signal, disconnected.signal])
            inspection = reader.read(candidate, scope)
            running.add(inspection)
            const status = await inspection
            scope.throwIfAborted()
            res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(status))
          } finally {
            res.off('close', cancel)
            if (inspection) running.delete(inspection)
            inspecting = false
          }
        } catch (error) {
          if (!res.destroyed && !res.headersSent)
            res
              .writeHead(error instanceof DOMException && error.name === 'TimeoutError' ? 504 : 503)
              .end()
        }
        return
      }
      if (req.method !== 'POST' || req.url !== '/deploy') return res.writeHead(404).end()
      if (signal.signal.aborted) return res.writeHead(503).end()
      if (
        req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
          'application/cloudevents+json' ||
        req.headers['content-encoding']
      )
        return res.writeHead(415).end()
      if (Number(req.headers['content-length']) > 16384) return res.writeHead(413).end()
      try {
        const bytes = await body(req)
        if (signal.signal.aborted) return res.writeHead(503).end()
        const { attempt, start } = engine.accept(bytes, req.headers)
        res.writeHead(202).end()
        if (start) {
          log(attempt + ' accepted')
          const operation = start(signal.signal)
            .then((entry) => log(status(entry)))
            .catch(() => log(attempt + ' inspect journal'))
          running.add(operation)
          void operation.finally(() => running.delete(operation))
        }
      } catch (error) {
        if (!res.headersSent) res.writeHead(error instanceof Conflict ? 409 : 400).end()
      }
    },
  )
  server.maxConnections = 64
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return {
    address: server.address(),
    async close() {
      signal.abort()
      const stopped = once(server, 'close')
      server.close()
      server.closeAllConnections()
      await stopped
      await Promise.allSettled(running)
    },
  }
}
