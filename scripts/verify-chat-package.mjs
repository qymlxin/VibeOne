// Run only against the archive just built on this machine, never against an untrusted download.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, constants, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { checkKit } from './chat-catalog-kit.mjs'
import { verifyChecksum } from './release-files.mjs'

export async function verifyPackage(file) {
  await verifyChecksum(file)
  const home = await mkdtemp(join(tmpdir(), 'vo-unpack-'))
  try {
    execFileSync('tar', ['-xzf', file, '-C', home])
    const dir = basename(file, '.tar.gz')
    assert.deepEqual(await readdir(home), [dir])
    const root = join(home, dir)
    for (const item of ['server/chat-host', 'tools/vibeone-chat', 'tools/vibeone-history-import'])
      await access(join(root, item), constants.X_OK)
    await checkKit(join(root, 'server/web'))
    const web = join(root, 'local/web')
    await checkKit(web, 'personal')
    const binary = join(root, 'local/vibeone-local')
    const data = join(home, 'private')
    execFileSync(binary, ['init', data], { env: { HOME: home } })

    const probe = createServer().listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const listen = '127.0.0.1:' + probe.address().port
    await new Promise((resolve) => probe.close(resolve))
    const host = spawn(binary, ['serve', data, '--until-stdin-closes'], {
      env: { HOME: home, CHAT_LISTEN: listen, CHAT_WEB: web },
      timeout: 20000,
    })
    const done = once(host, 'close')
    let log = ''
    host.stderr.on('data', (chunk) => {
      log += chunk
    })
    try {
      const ready = 'VibeOne local Host listening on ' + listen
      for (let i = 0; i < 100 && host.exitCode === null && !log.includes(ready); i++)
        await delay(100)
      assert.ok(log.includes(ready), 'The packaged local Host did not start')
      const get = (path) => fetch('http://' + listen + path, { signal: AbortSignal.timeout(3000) })
      assert.deepEqual(await (await get('/healthz')).json(), { status: 'ok' })
      assert.equal(await (await get('/')).text(), await readFile(join(web, 'index.html'), 'utf8'))
    } finally {
      host.stdin.end()
      const [code] = await done
      assert.equal(code, 0)
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
