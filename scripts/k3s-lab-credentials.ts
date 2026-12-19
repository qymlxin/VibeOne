import assert from 'node:assert/strict'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'

export async function privateLabDirectory(dir: string) {
  assert.ok(process.env.NODE_EXTRA_CA_CERTS && process.env.NODE_TLS_REJECT_UNAUTHORIZED !== '0')
  const s = await lstat(dir)
  assert.ok(s.isDirectory() && s.uid === process.getuid?.() && !(s.mode & 0o077))
}

export async function readPrivate(dir: string, name: string) {
  assert.match(name, /^[a-z0-9][a-z0-9.-]+$/)
  const fd = await open(
    join(dir, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const s = await fd.stat()
    assert.ok(
      s.isFile() &&
        s.uid === process.getuid?.() &&
        !(s.mode & 0o077) &&
        s.size > 0 &&
        s.size <= 16384,
    )
    return (await fd.readFile('utf8')).trim()
  } finally {
    await fd.close()
  }
}
