import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import test from 'node:test'
import { productPaths } from '../scripts/pilot-files.ts'

test('the delivery archive contains its entry points and every package path', () => {
  for (const path of productPaths) assert.ok(existsSync(path), path)
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  for (const script of Object.values<string>(scripts)) {
    for (const [, file] of script.matchAll(/(?:^|\s)([\w/-]+\.(?:mjs|ts|json))\b/g))
      assert.ok(existsSync(file!), file)
  }
})

test('both languages of the delivery guides work in a standalone source archive', () => {
  const packaged = productPaths.map((path) => resolve(path))
  const docs = [
    'README.md',
    'GLOSSARY.md',
    'assets/brand/README.md',
    'packages/plugin-sdk/README.md',
    ...['docs', 'deploy'].flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.md') && !file.endsWith('.zh-CN.md'))
        .map((file) => join(dir, file)),
    ),
  ]
  for (const original of docs) {
    for (const path of [original, original.replace(/\.md$/, '.zh-CN.md')]) {
      const content = readFileSync(path, 'utf8')
      for (const match of content.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)) {
        const href = match[1]!
        if (/^https?:\/\//.test(href)) continue
        const target = resolve(dirname(path), href)
        assert.ok(
          packaged.some((root) => target === root || target.startsWith(root + sep)) &&
            existsSync(target),
          path + ' → ' + href,
        )
      }
    }
  }
})
