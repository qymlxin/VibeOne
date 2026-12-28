import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { waitForTemporaryHost } from './verify-ready.mjs'

const message = Buffer.from('VibeOne local Host listening on 127.0.0.1:4331\n')
function fixture() {
  const child = Object.assign(new EventEmitter(), {
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
  })
  return {
    child,
    check() {
      for (const name of ['exit', 'error']) assert.equal(child.listenerCount(name), 0)
      for (const name of ['data', 'end', 'close', 'error'])
        assert.equal(child.stderr.listenerCount(name), 0)
      child.stderr.destroy()
    },
  }
}

test('the manual archive fixture waits for every byte of the first readiness line', async () => {
  for (let n = 0; n < message.length; n++) {
    const { child, check } = fixture()
    let ready = false
    const result = waitForTemporaryHost(child).then(() => {
      ready = true
    })
    child.stderr.write(message.subarray(0, n))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(ready, false)
    child.stderr.end(Buffer.concat([message.subarray(n), Buffer.from('later diagnostic\n')]))
    await result
    check()
  }
  const { child, check } = fixture()
  const result = waitForTemporaryHost(child)
  for (const byte of message) child.stderr.write(Buffer.of(byte))
  await result
  check()
})

test('a different first line, wrong port, or a missing newline fails without echoing stderr', async () => {
  for (const text of [
    'private text\n' + message,
    'VibeOne local Host listening on 127.0.0.1:4332\n',
    message.toString().trim() + '0\n',
    message.toString().trim(),
    'x'.repeat(8192),
    '',
  ]) {
    const { child, check } = fixture()
    const result = waitForTemporaryHost(child)
    child.stderr.end(text)
    await assert.rejects(
      result,
      /^Error: Temporary Host readiness check (received an unexpected first line|ended early)$/,
    )
    check()
  }
})

test('a failed or stalled child cannot leave a pending listener or open the window', async () => {
  for (const fail of [
    (c) => c.emit('exit', 1),
    (c) => c.emit('error', Error('private')),
    (c) => c.stderr.destroy(Error('private')),
    (c) => c.stderr.destroy(),
    () => {},
  ]) {
    const { child, check } = fixture()
    const result = waitForTemporaryHost(child, 100)
    child.stderr.write(message.subarray(0, 10))
    fail(child)
    await assert.rejects(result, /^Error: Temporary Host readiness check (ended early|timed out)$/)
    check()
  }
  const { child, check } = fixture()
  child.exitCode = 1
  await assert.rejects(waitForTemporaryHost(child), /ended early/)
  check()
})
