import test from 'node:test'
import assert from 'node:assert/strict'
import {
  canonicalAnswer,
  certificateDays,
  dnsRecord,
  domainName,
  expectedAnswers,
} from '../packages/contracts/domain-health.ts'

test('a domain check binds exactly one concrete DNS hostname and bounded policy', () => {
  assert.equal(domainName.parse('EDGE.Shop.Example.'), 'edge.shop.example')
  const maximum = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.')
  assert.equal(domainName.parse(maximum + '.'), maximum)
  for (const value of [
    'localhost',
    '127.1',
    '1.2.3.4',
    '0x7f.0.0.0x1',
    '0177.0.0.1',
    '::1',
    '[::1]',
    '*.*.test',
    'https://edge.test',
    'user@edge.test',
    'edge.test:443',
    'edge.test?x=y',
    'edge.test/path',
    'edge.test\nother.test',
    'edge.test,foo.test',
    'edge.test..',
    'edge..test',
    'edge.-test',
    'a.'.repeat(130) + 'example',
    'K.test',
    '域名.测试',
    'edge.test\0',
    maximum + 'e',
    'a'.repeat(64) + '.test',
  ]) {
    assert.equal(domainName.safeParse(value).success, false, value)
  }
  assert.equal(domainName.parse('xn--fsqu00a.xn--0zwm56d'), 'xn--fsqu00a.xn--0zwm56d')
  for (const n of [0, 1.01, 366, '1', Infinity])
    assert.equal(certificateDays.safeParse(n).success, false)
  for (const n of [1, 30, 365]) assert.equal(certificateDays.parse(n), n)
  for (const kind of ['ANY', 'TXT', 'MX', 'NS', 'AAAAA'])
    assert.equal(dnsRecord.safeParse(kind).success, false)
})
test('approved DNS answers are unique canonical addresses or one distinct alias', () => {
  const host = 'orders.example'
  assert.equal(canonicalAnswer('AAAA', '2001:0DB8:0:0000:0:0:0:1'), '2001:db8::1')
  assert.deepEqual(expectedAnswers(host, 'A', ['192.0.2.2', '192.0.2.1']), [
    '192.0.2.1',
    '192.0.2.2',
  ])
  assert.deepEqual(expectedAnswers(host, 'CNAME', ['Edge.EXAMPLE.']), ['edge.example'])
  for (const input of [
    [],
    ['192.0.2.1', '192.0.2.1'],
    ['192.0.2.00'],
    ['192.0.2.0/24'],
    ['192.0.2.4:8080'],
    ['999.0.0.1'],
    ['::1'],
    Array.from({ length: 17 }, (_, i) => '192.0.2.' + i),
  ])
    assert.equal(expectedAnswers(host, 'A', input), undefined)
  for (const input of [
    ['fe80::1%eth0'],
    ['2001:db8::1', '2001:0DB8:0:0:0:0:0:1'],
    ['::gg'],
    ['192.0.2.1'],
  ])
    assert.equal(expectedAnswers(host, 'AAAA', input), undefined)
  for (const input of [
    ['ORDERS.example.'],
    ['a.example', 'b.example'],
    ['*.example'],
    ['192.0.2.1'],
  ])
    assert.equal(expectedAnswers(host, 'CNAME', input), undefined)
})
