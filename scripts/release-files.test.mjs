import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { packages, verifyChecksum, writeChecksum } from './release-files.mjs'

test('only exact file and digest pairs can enter a distribution', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'vo-parts-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, packages.macos)
  const digest = file + '.sha256'
  await writeFile(file, '')
  await assert.rejects(writeChecksum(file), /nonempty/)
  const data = Buffer.alloc(200_000, 7)
  const line = createHash('sha256').update(data).digest('hex') + '  ' + packages.macos + '\n'
  await writeFile(file, data)
  await writeChecksum(file)
  assert.equal(await readFile(digest, 'utf8'), line)
  assert.equal(await verifyChecksum(file), line)
  await assert.rejects(writeChecksum(file), /EEXIST/)
  for (const invalid of [
    line + line,
    line.trim(),
    line.replace('macOS', 'Linux'),
    line.toUpperCase(),
  ]) {
    await writeFile(digest, invalid)
    await assert.rejects(verifyChecksum(file), /mismatch/)
  }
  await writeFile(digest, line)
  await writeFile(file, 'changed')
  await assert.rejects(verifyChecksum(file), /mismatch/)
  await rm(file)
  await symlink(digest, file)
  await assert.rejects(verifyChecksum(file), /regular file/)
  await rm(file)
  await writeFile(file, data)
  await rm(digest)
  await symlink(file, digest)
  await assert.rejects(verifyChecksum(file), /regular file/)
})
