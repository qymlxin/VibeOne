import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tree } from './integrity.mjs'

let bundled
export function release() {
  // The inventory lives in the sealed app archive. Both engines use this
  // runner, independent of earlier user-installed components.
  return (bundled ??= JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8')))
}

export async function resolveWorker({ resource }, book = release()) {
  const dir = join(resource, 'runner')
  if (!book.base?.['worker.cjs']) throw Error('sdk')
  await tree(dir, book.base)
  return join(dir, 'worker.cjs')
}
