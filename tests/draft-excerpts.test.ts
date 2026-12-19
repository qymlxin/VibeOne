import test from 'node:test'
import assert from 'node:assert/strict'
import {
  excerpt,
  excerptLimit,
  isWhole,
  originalOffset,
  restrict,
  whole,
} from '../packages/contracts/draft-excerpts.ts'

const span = (start: number, end: number) => ({ start, end })

test('retained source spans preserve code points, delimiters and any omitted edges', () => {
  const text = '🔒西店\r\n省略卡号\r退款\n含税'
  assert.ok(isWhole(text, whole(text)))
  assert.equal(excerpt(text, whole(text)), text)
  const ranges = [span(2, 6), span(11, 13)]
  assert.equal(excerpt(text, ranges), '〔已省略〕西店\r\n〔已省略〕退款〔已省略〕')
  assert.ok(!isWhole(text, ranges))
  assert.equal(excerpt('〔已省略〕', whole('〔已省略〕')), '〔已省略〕')
})

test('one invalid range invalidates an entire copy, including split CRLF or emoji', () => {
  const text = 'a🪴\r\n b\t'
  for (const ranges of [
    [],
    [span(-1, 1)],
    [span(1, 1)],
    [span(1, 0)],
    [span(1, 9)],
    [span(1, 2)],
    [span(2, 3)],
    [span(3, 4)],
    [span(4, 6)],
    [span(1.5, 3)],
    [span(0, NaN)],
    [span(3, 6)],
    [span(3, 6), span(7, 8)],
    [span(0, 1), span(1, 3)],
    [span(0, 3), span(1, 3)],
    [span(6, 7), span(0, 1)],
  ])
    assert.equal(excerpt(text, ranges), undefined, JSON.stringify(ranges))
  const many = Array.from({ length: excerptLimit + 1 }, (_, i) => span(i * 2, i * 2 + 1))
  assert.equal(excerpt('x '.repeat(many.length), many), undefined)
  assert.equal(
    excerpt('x '.repeat(many.length), many.slice(1))?.split('x').length,
    excerptLimit + 1,
  )
})

test('browser offsets map to original code units including CRLF and lone CR', () => {
  const source = '🪴\r\n货\r款\nA\r\nB'
  const area = source.replace(/\r\n?/g, '\n')
  for (let i = 0; i <= area.length; i++) {
    const offset = originalOffset(source, i)
    assert.equal(source.slice(0, offset).replace(/\r\n?/g, '\n'), area.slice(0, i))
    assert.ok(!(source[offset - 1] === '\r' && source[offset] === '\n'))
  }
})

test('an additional exclusion or intersection can never add back a hidden unit', () => {
  const source = 'A-private-B-private-C'
  const first = restrict(whole(source), span(1, 10), false)
  const both = restrict(first, span(11, 20), false)
  assert.equal(excerpt(source, both), 'A〔已省略〕B〔已省略〕C')
  assert.equal(excerpt(source, restrict(both, span(0, 15), true)), 'A〔已省略〕B〔已省略〕')
  assert.equal(excerpt(source, restrict(both, span(1, 10), true)), undefined)
  for (let start = 0; start < source.length; start++)
    for (let end = start + 1; end <= source.length; end++) {
      for (const keep of [true, false]) {
        const next = restrict(both, span(start, end), keep)
        const expected = [0, 10, 20].filter((i) => (start <= i && i < end) === keep)
        assert.deepEqual(
          next,
          expected.map((i) => span(i, i + 1)),
        )
      }
    }
})
