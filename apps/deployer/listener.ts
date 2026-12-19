import { createServer, type IncomingMessage } from 'node:http'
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
  const engine = delivery(spec, secrets, journal)
  const running = new Set<Promise<void>>()
  const signal = new AbortController()
  const server = createServer(
    { headersTimeout: 5000, requestTimeout: 10000, keepAliveTimeout: 2000, maxHeaderSize: 8192 },
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      if (req.method === 'GET' && req.url === '/readyz') {
        res.writeHead(signal.signal.aborted ? 503 : 200).end()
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
  server.listen(spec.port, '127.0.0.1')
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
