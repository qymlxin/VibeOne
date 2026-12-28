// Build-time only. Project discovery does not activate or grant a package.
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { stage } from '../apps/web/chat/stage.mjs'
import { catalog } from '../apps/web/chat/catalog.ts'

const approved = [
  ['brief', 'composer.write'],
  ['references', 'composer.write'],
  ['excerpt', 'selection.read'],
  ['notify', 'activity.read'],
  ['journal', 'storage.local'],
  ['board', 'storage.local'],
  ['insights', 'insights.read'],
  ['diagnostics', 'insights.read'],
]
const sources = fileURLToPath(new URL('../examples/chat-plugins/', import.meta.url))

async function ordinaryFile(path) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024)
    throw Error('Expected an ordinary bounded App file')
  return readFile(path)
}
export async function checkKit(web, expected = 'empty') {
  if (!['empty', 'personal'].includes(expected)) throw Error('Unknown App distribution')
  const assets = join(web, 'assets')
  const apps = join(assets, 'apps')
  for (const directory of [web, assets, apps]) {
    if (!(await lstat(directory)).isDirectory()) throw Error('Expected ordinary App directories')
  }
  const raw = await ordinaryFile(join(apps, 'catalog.json'))
  const index = catalog.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))
  const grants = expected === 'empty' ? [] : approved
  if (index.project !== null || index.apps.length !== grants.length)
    throw Error('Unexpected packaged App list or project scope')
  const files = new Set(await readdir(apps))
  files.delete('catalog.json')
  for (const [i, { manifest, digest }] of index.apps.entries()) {
    const [slug, permission] = grants[i]
    if (manifest.id !== 'dev.vibeone.' + slug || manifest.permissions[0] !== permission)
      throw Error('Unexpected packaged App ID or permission')
    const name = digest + '.mjs'
    if (!files.delete(name)) throw Error('Missing or duplicate App bundle')
    const bytes = await ordinaryFile(join(apps, name))
    if (createHash('sha256').update(bytes).digest('hex') !== digest)
      throw Error('App digest mismatch')
  }
  if (files.size) throw Error('Unexpected files in the distribution App directory')
  return index
}

export async function populateKit(copy) {
  await checkKit(copy)
  await stage(
    approved.map(([slug]) => join(sources, slug)),
    null,
    copy,
  )
  return checkKit(copy, 'personal')
}
