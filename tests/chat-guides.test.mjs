import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// The historical archive is a snapshot. Only current guides and prototypes
// should resolve against the current checkout, even in a source tree without Git.
const entryPoints = [
  'README',
  'GLOSSARY',
  'MEMORY',
  'docs/README',
  'assets/brand/README',
  'clients/desktop/README',
  'deploy/chat/README',
  'deploy/chat/node-kit/README',
  'packages/plugin-sdk/README',
]
const guides = new Set(entryPoints.flatMap((name) => [name + '.md', name + '.zh-CN.md']))
for (const directory of ['docs/adr', 'docs/design/chat', 'docs/guides']) {
  for (const file of readdirSync(directory)) {
    if (/\.(?:md|html)$/.test(file)) guides.add(join(directory, file))
  }
}

test('active documentation ships in both languages with working local links and prototypes', () => {
  const missing = []
  for (const file of guides) {
    if (file.endsWith('.md')) {
      const pair = file.endsWith('.zh-CN.md')
        ? file.replace(/\.zh-CN\.md$/, '.md')
        : file.replace(/\.md$/, '.zh-CN.md')
      if (!guides.has(pair)) missing.push(file + ' needs ' + pair)
    }
    const source = readFileSync(file, 'utf8')
    const refs = source.matchAll(/\]\(([^\s)]+)\)|\b(?:href|src|srcset)="([^"]+)"/g)
    for (const match of refs) {
      const href = match[1] ?? match[2]
      if (/^(?:[a-z]+:|[#/?$:{])/i.test(href)) continue
      const path = decodeURIComponent(href.split(/[?#]/, 1)[0])
      if (!existsSync(join(dirname(file), path))) missing.push(file + ' -> ' + href)
    }
  }
  assert.deepEqual(missing, [])
})
