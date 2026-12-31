import { session } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export function offline(dir, panel) {
  if (panel !== 'setup' && panel !== 'connection') throw Error('Unknown offline panel')
  const base = 'vo-local://' + panel + '/'
  const assets = {
    'index.html': 'text/html',
    [panel + '.css']: 'text/css',
    [panel + '.js']: 'text/javascript',
    'light.svg': 'image/svg+xml',
    'dark.svg': 'image/svg+xml',
  }
  const partition = session.fromPartition(panel + '-' + randomUUID(), { cache: false })
  partition.setPermissionCheckHandler(() => false)
  partition.setPermissionRequestHandler((_wc, _p, reply) => reply(false))
  partition.setDevicePermissionHandler(() => false)
  partition.setDisplayMediaRequestHandler((_r, reply) => reply(null))
  partition.on('will-download', (event) => event.preventDefault())
  const allowed = (req) =>
    req.method === 'GET' &&
    req.url.startsWith(base) &&
    Object.hasOwn(assets, req.url.slice(base.length))
  partition.webRequest.onBeforeRequest((req, reply) => reply({ cancel: !allowed(req) }))
  partition.protocol.handle('vo-local', async (req) => {
    if (!allowed(req)) return new Response(null, { status: 404 })
    const file = req.url.slice(base.length)
    try {
      const path = panel === 'connection' && file === 'index.html' ? 'connection.html' : file
      const bytes = await readFile(join(dir, 'view', path))
      return new Response(bytes, {
        headers: {
          'Content-Type': assets[file] + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  return partition
}
