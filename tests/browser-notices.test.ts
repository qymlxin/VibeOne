import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  browserNotices,
  checkBrowserNotices,
  contributingInputs,
  inlineNotices,
} from '../scripts/browser-notices.ts'

function workspace(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-notices-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function folder(name: string, scope = '') {
    const path = join(root, scope, 'node_modules', name)
    mkdirSync(path, { recursive: true })
    writeFileSync(
      join(path, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', license: 'MIT' }),
    )
    return path
  }
  return { root, folder }
}

test('count CSS inlined fonts but omit packages with no contribution to an offline file', () => {
  const font = 'node_modules/@fontsource-variable/manrope/files/font.woff2'
  const meta = {
    inputs: { 'theme.css': { imports: [{ kind: 'url-token', path: font }] } },
    outputs: {
      css: { inputs: { 'theme.css': { bytesInOutput: 10 } } },
      js: {
        inputs: {
          'node_modules/a/js': { bytesInOutput: 20 },
          'node_modules/b/js': { bytesInOutput: 0 },
        },
      },
    },
  }
  assert.deepEqual(contributingInputs(meta), ['theme.css', font, 'node_modules/a/js'])
})

test('retain exact license and copyright notices, deduplicate files and escape embedded markup', (t) => {
  const { root, folder } = workspace(t)
  const pkg = folder('@test/library')
  const text = 'Test </script><script>throw 1</script> & </SCRIPT>\r\n'
  writeFileSync(join(pkg, 'License.md'), text)
  writeFileSync(join(pkg, 'CopyrightNotice.txt'), 'Additional notice')
  const entries = browserNotices(
    ['node_modules/@test/library/one.js', 'node_modules/@test/library/two.js?query', 'own.js'],
    root,
  )
  assert.equal(entries.length, 1)
  assert.equal(entries[0]?.files.length, 2)
  assert.equal(entries[0]?.files[1]?.text, text)
  const block = inlineNotices(entries)
  assert.equal(block.match(/<\/script>/gi)?.length, 1)
  assert.deepEqual(JSON.parse(block.slice(block.indexOf('>') + 1, -9)), entries)
  assert.throws(() => checkBrowserNotices(entries), /Missing browser attribution/)
})

test('reject absent, linked, binary and contradictory notice texts', (t) => {
  const { root, folder } = workspace(t)
  const base = folder('testlib')
  const path = join(base, 'LICENSE')
  const inputs = ['node_modules/testlib/app.js']
  assert.throws(() => browserNotices(inputs, root), /Missing license/)
  symlinkSync('package.json', path)
  assert.throws(() => browserNotices(inputs, root), /Unexpected/)
  rmSync(path)
  writeFileSync(path, 'a\0b')
  assert.throws(() => browserNotices(inputs, root), /binary/)
  writeFileSync(path, 'one')
  writeFileSync(join(folder('testlib', 'other'), 'LICENSE'), 'two')
  assert.throws(
    () => browserNotices([...inputs, 'other/node_modules/testlib/other.js'], root),
    /Conflicting/,
  )
})

test('ship both the QR component and its embedded encoder notices', () => {
  const fromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url))
  const [qr] = browserNotices([fromWeb.resolve('qrcode.react')])
  assert.equal(qr?.identifier, 'ISC')
  assert.match(qr.files.find((file) => file.name === 'LICENSE')?.text ?? '', /Paul O/)
  const embedded = qr.files.find((file) => file.name === 'LICENSE.qrcodegen')
  assert.ok(embedded)
  assert.equal(
    createHash('sha256').update(embedded.text).digest('hex'),
    'ba5a977288ff7463c51ea0cc5bf5a34372707985655c1ccc054f2a0caa3d9bff',
  )
})
