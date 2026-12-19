import assert from 'node:assert/strict'
import test from 'node:test'
import {
  meetsCapacity,
  mountpoint,
  nodeCapacity,
  nodeCapacityProof,
  nodeCapacityUrl,
} from '../packages/contracts/node-capacity.ts'

const limits = { minMemoryPercent: 5, minSpacePercent: 10, minInodesPercent: 8 }
const policy = { mountpoint: '/data', ...limits }
const proof = { ...limits, memoryBp: 500, spaceBp: 1000, inodesBp: 800, writable: true }

test('an exact, bounded Linux mount label is required for combined checks', () => {
  const longest = '/' + 'a'.repeat(255)
  for (const path of ['/', '/var/lib/docker', '/设备/订单_1.0', '/.hidden', '/db+data-2', longest])
    assert.ok(mountpoint.safeParse(path).success, path)
  for (const path of [
    '',
    'data',
    ' /',
    '/.',
    '/data/..',
    '/data/.',
    '/data/',
    '/data//log',
    '///',
    '/disk*',
    '/tmp/{foo}',
    '/x|y',
    '/[ab]',
    '/a\\b',
    '/a b',
    '/a\n',
    '/\0',
    '/data\t1',
    '/x?',
    '/a%2fb',
    longest + 'a',
  ])
    assert.equal(mountpoint.safeParse(path).success, false, path)
  for (const url of ['https://metrics.example/metrics', 'http://127.0.0.1:9100/metrics'])
    assert.equal(nodeCapacityUrl(url), true, url)
  for (const url of [
    'http://metrics.example',
    'https://a:b@metrics.example/',
    'https://metrics.example/metrics?collect[]=filesystem',
    'https://metrics.example/#/a',
    'https://metrics.example/%2e',
    'file:///metrics',
  ])
    assert.equal(nodeCapacityUrl(url), false, url)
})

test('capacity requires all three explicit minimum percentages and no override fields', () => {
  assert.deepEqual(nodeCapacity.parse(policy), policy)
  for (const key of Object.keys(limits)) {
    for (const value of [1, 100])
      assert.ok(nodeCapacity.safeParse({ ...policy, [key]: value }).success)
    for (const value of [undefined, null, '5', -1, 0, 1.1, 101, NaN, Infinity])
      assert.equal(nodeCapacity.safeParse({ ...policy, [key]: value }).success, false)
  }
  for (const extra of [
    { mountpoint: undefined },
    { device: 'vda' },
    { mounts: ['/'] },
    { command: 'x' },
    { ignoreReadOnly: true },
  ])
    assert.equal(nodeCapacity.safeParse({ ...policy, ...extra }).success, false)
})

test('signed capacity proof requires exact policy minima and complete healthy readings without host data', () => {
  assert.ok(meetsCapacity(policy, proof))
  assert.ok(meetsCapacity(policy, { ...proof, memoryBp: 10000 }))
  for (const patch of [
    { memoryBp: 499 },
    { spaceBp: 999 },
    { inodesBp: 799 },
    { memoryBp: 500.5 },
    { spaceBp: 10_001 },
    { inodesBp: NaN },
    { writable: false },
    { writable: undefined },
    { minSpacePercent: 0 },
    { minInodesPercent: undefined },
    { mountpoint: policy.mountpoint },
    { device: 'vda' },
    { raw: 'body' },
  ]) {
    assert.equal(nodeCapacityProof.safeParse({ ...proof, ...patch }).success, false)
    assert.equal(meetsCapacity(policy, { ...proof, ...patch }), false)
  }
  assert.equal(meetsCapacity(policy, undefined), false)
  for (const key of Object.keys(limits))
    assert.equal(meetsCapacity(policy, { ...proof, [key]: 1 }), false)
})
