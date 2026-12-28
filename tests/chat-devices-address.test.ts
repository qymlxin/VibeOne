import assert from 'node:assert/strict'
import test from 'node:test'
import { deviceAddress, localDeviceHost } from '../apps/web/chat/devices-address.ts'

test('only the canonical trusted HTTPS origin and one slash are encoded', () => {
  for (const origin of [
    'https://work.example.org',
    'https://chat.corp:8443',
    'https://127.example.org',
    'https://192.168.1.42',
    'https://[2001:db8::1]:9443',
    new URL('https://示例.example').origin,
  ]) {
    assert.equal(deviceAddress(origin, true), origin + '/')
    assert.equal(deviceAddress(origin, false), undefined)
  }
  const page = new URL('https://alice:example@work.example.org:443/p/VO?code=secret#token')
  assert.equal(deviceAddress(page.origin, true), 'https://work.example.org/')
  assert.equal(deviceAddress(page.href, true), undefined)
})

test('reject local destinations including canonical browser aliases', () => {
  for (const name of [
    'localhost',
    'LocalHost.',
    'other.localhost.',
    'localhost.localdomain',
    'localhost6.localdomain6',
    'ip6-localhost',
    'ip6-loopback',
    '0',
    '0.0.0.0',
    '127.0.0.1',
    '127.255.128.1',
    '127.1',
    '0177.0.0.1',
    '0x7f000001',
    '2130706433',
    '[::]',
    '[::1]',
    '[0:0:0:0:0:0:0:1]',
    '[::ffff:127.0.0.1]',
    '[::ffff:0.0.0.0]',
    '[::7fff:ffff]',
  ]) {
    const url = new URL('https://' + name + ':4431')
    assert.equal(localDeviceHost(url.hostname), true)
    assert.equal(deviceAddress(url.origin, true), undefined)
  }
})

test('reject incomplete, opaque, noncanonical and decorated values', () => {
  for (const value of [
    '',
    'null',
    'http://work.example.org',
    'file:///tmp/example',
    'blob:https://work.example.org',
    'https://work.example.org/',
    'https://user@work.example.org',
    'https://work.example.org?code=secret',
    'https://work.example.org#other',
    'https://work.example.org:0',
    'https://invalid..name',
    'https://-invalid.example',
    'https://a-.example',
    'https://' + 'x'.repeat(64) + '.org',
    'https://' + 'x.'.repeat(256) + 'org',
  ])
    assert.equal(deviceAddress(value, true), undefined)
})
