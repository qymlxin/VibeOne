import test from 'node:test'
import assert from 'node:assert/strict'
import { readDocument } from '../tools/reader/parse.mjs'

test('offline reader keeps GFM structure and links to visible descendants only', () => {
  const result = readDocument(
    'docs/guide.mdx',
    [
      '# Release',
      '',
      '| step | status |',
      '| --- | --- |',
      '| 1 | shipped |',
      '',
      '- [x] local',
      '- [ ] staging',
      '',
      '    sample',
      '',
      '~~~js',
      'const ok = true',
      '~~~',
      '',
      '[guide](./child/release%20notes.md) [diagram](safe.svg) [other](../notes.md)',
    ].join('\n'),
  )
  assert.equal(result.kind, 'Markdown')
  const json = JSON.stringify(result)
  assert.match(json, /table.*shipped.*☑.*☐.*pre.*const ok = true/)
  assert.match(json, /docs\/child\/release notes.md/)
  assert.match(json, /docs\/safe.svg/)
  assert.doesNotMatch(json, /\.\./)
})

test('HTML and Markdown project only reviewed text and never forward markup attributes', () => {
  for (const kind of ['html', 'md']) {
    const source =
      '<div id="ignored" style="color:red"><h1>Preview</h1><img alt="diagram" src="thumb.png">' +
      '<script>omitted</script><style>omitted</style><form>omitted</form><svg>omitted</svg>' +
      '<iframe>omitted</iframe><p hidden>omitted</p><b onclick="omitted">Safe</b></div>'
    const result = JSON.stringify(readDocument('intro.' + kind, source))
    assert.match(result, /Preview.*diagram.*Safe/)
    assert.doesNotMatch(result, /omitted|ignored|style|onclick|thumb.png|iframe|script|svg/)
  }
  for (const url of [
    'https://example.invalid/readme.md',
    '//example.invalid/demo.md',
    '/readme.md',
    'file:///tmp/example.md',
    'outside/%2e%2e/test.md',
    'folder%5Ctest.md',
    '.env.md',
    'example.txt',
    'target.md?query',
    '%2fother.md',
    'Read%00.md',
    '%XX.md',
    'same.html',
  ]) {
    const result = readDocument('same.html', '<a href="' + url + '">Open</a>')
    assert.deepEqual(result.content, ['Open'])
  }
})

test('SVG stays in image mode and unsupported sources stay out of the view model', () => {
  assert.deepEqual(
    readDocument('test.svg', '<svg viewBox="0 0 8 8"><rect width="4" height="8"/></svg>'),
    { kind: 'SVG' },
  )
  for (const content of [
    '<!DOCTYPE svg>',
    '<script/>',
    '<image href="outside"/>',
    '<foreignObject/>',
    '<use/>',
    '<g onload="x"/>',
  ])
    assert.throws(() => readDocument('test.SVG', '<svg>' + content + '</svg>'), /diagram/)
  assert.equal(readDocument('empty.md', '  ').kind, 'empty')
  assert.throws(() => readDocument('huge.md', '文'.repeat(90000)), /size/)
  assert.throws(
    () => readDocument('deep.html', '<b>'.repeat(50) + 'x' + '</b>'.repeat(50)),
    /complex/,
  )
  assert.throws(() => readDocument('many.html', '<hr>'.repeat(5001)), /complex/)
  assert.throws(() => readDocument('plain.txt', 'other'), /format/)
})
