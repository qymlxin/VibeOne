import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { event, signedRequest, verifyRequest } from '../src/index.ts'

test('extension signatures bind the exact payload and timestamp', () => {
  const key = randomBytes(32).toString('hex')
  const { body, headers } = signedRequest(
    event('ONE', '1', 'test', 'record', new Date().toISOString(), { test: true }),
    key,
  )
  const at = headers['x-vibeone-timestamp'],
    sig = headers['x-vibeone-signature']
  assert.ok(verifyRequest(Buffer.from(body), at, sig, key))
  assert.equal(verifyRequest(body + ' ', at, sig, key), false)
  assert.equal(verifyRequest(body, at, sig, key, Date.now() + 310000), false)
  assert.equal(verifyRequest(body, at, 'wrong', key), false)
})
