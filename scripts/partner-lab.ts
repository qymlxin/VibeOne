// Isolated receiving side for the integration exercise. No external system is invoked.
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { readDeployment, verifyRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'

export async function partner(
  project: string,
  environment: string,
  signingKey: string,
  pluginKey: string,
) {
  const requests = new Map<string, Deployment>(),
    notices = new Map<string, string>()
  let invalid = false
  const receiver = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/ready') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('OK')
      return
    }
    try {
      if (req.method !== 'POST') throw Error()
      const chunks: Buffer[] = []
      let count = 0
      for await (const part of req) {
        count += part.length
        if (count > 64 * 1024) throw Error()
        chunks.push(part)
      }
      const raw = Buffer.concat(chunks)
      if (req.url === '/pipeline') {
        const job = readDeployment(raw, req.headers, { project, environment, signingKey })
        if (!requests.has(job.attempt)) requests.set(job.attempt, job)
        // HTTP acceptance is not a delivery receipt.
        res.writeHead(202).end()
      } else if (req.url === '/events') {
        if (
          !verifyRequest(
            raw,
            String(req.headers['x-vibeone-timestamp']),
            String(req.headers['x-vibeone-signature']),
            pluginKey,
          )
        )
          throw Error()
        const event = JSON.parse(raw.toString())
        if (
          event.source !== '/vibeone/projects/' + project ||
          !event.type.startsWith('io.vibeone.release.') ||
          Object.keys(event.data).some((key) => !['actor', 'requirement', 'sequence'].includes(key))
        )
          throw Error()
        notices.set(event.source + '#' + event.id, event.type)
        res.writeHead(204).end()
      } else throw Error()
    } catch {
      invalid = true
      res.writeHead(400).end()
    }
  })
  receiver.listen(0, '127.0.0.1')
  await once(receiver, 'listening')
  const address = receiver.address()
  if (!address || typeof address === 'string') throw Error('Could not start lab receiver')
  async function wait(ready: () => boolean) {
    const deadline = Date.now() + 15_000
    while (!ready()) {
      if (invalid) throw Error('Partner rejected an event')
      if (Date.now() >= deadline) throw Error('Timed out waiting for signed delivery')
      await delay(50)
    }
  }
  return {
    url: 'http://127.0.0.1:' + address.port,
    async firstRequest() {
      await wait(() => requests.size > 0)
      return Array.from(requests.values())[0]!
    },
    async completed() {
      await wait(() => Array.from(notices.values()).includes('io.vibeone.release.close'))
      if (invalid || requests.size !== 1) throw Error('Unexpected deployment sequence')
      return notices.size
    },
    async close() {
      const stopped = once(receiver, 'close')
      receiver.close()
      receiver.closeAllConnections()
      await stopped
    },
  }
}

// Like a local reverse proxy, preserve the service's configured public Host.
// The socket destination is always the disposable instance on loopback.
export function client(port: number) {
  return async function call<T>(
    path: string,
    credential: string,
    payload?: unknown,
    options: { headers?: Record<string, string>; expected?: number } = {},
  ): Promise<T> {
    const body = payload === undefined ? undefined : JSON.stringify(payload)
    const headers: Record<string, string> = { host: '127.0.0.1', ...options.headers }
    if (credential) headers.authorization = 'Bearer ' + credential
    if (body && !headers['content-type']) headers['content-type'] = 'application/json'
    return await new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method: body ? 'POST' : 'GET',
          headers,
          signal: AbortSignal.timeout(8000),
        },
        (res) => {
          res.setEncoding('utf8')
          let text = ''
          res.on('data', (part) => {
            text += part
          })
          res.on('error', reject)
          res.on('end', () => {
            if (res.statusCode !== (options.expected ?? 200))
              return reject(Error('Unexpected HTTP ' + res.statusCode + ' at ' + path))
            try {
              resolve(JSON.parse(text))
            } catch {
              reject(Error('Expected JSON at ' + path))
            }
          })
        },
      )
      req.on('error', reject)
      req.end(body)
    })
  }
}
