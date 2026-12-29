import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { launchOrigin } from '../policy.mjs'

function launcher(t) {
  const home = mkdtempSync(join(tmpdir(), 'VibeOne Connect '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const folder = join(home, 'VibeOne Connect')
  const runtime = join(folder, 'runtime')
  const client = join(runtime, 'VibeOne.app/Contents/MacOS')
  const file = join(folder, 'Connect to Server.command')
  mkdirSync(client, { recursive: true })
  copyFileSync(new URL('Connect.command', import.meta.url), file)
  const stub = (at, source) => writeFileSync(at, '#!/bin/sh\n' + source, { mode: 0o700 })
  stub(join(runtime, 'vibeone-local'), 'touch "$HOME/launched"')
  stub(
    join(client, 'VibeOne'),
    `if env | grep -q unexpected; then exit 2; fi
test "$#" -eq 1 && test "$1" = "--user-data-dir=$HOME/Library/Application Support/VibeOne Connect" || exit 3
printf 'CONNECTED=%s' "$CHAT_ORIGIN"`,
  )
  return (input) => {
    const child = spawnSync(file, [], {
      input,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        HOME: home,
        CHAT_ORIGIN: 'https://unexpected.invalid',
        CHAT_OWNER: 'unexpected',
        VO_PERSONAL_PORT: 'unexpected',
        OPENAI_API_KEY: 'unexpected',
        ANTHROPIC_API_KEY: 'unexpected',
        NODE_OPTIONS: 'unexpected',
      },
    })
    assert.ifError(child.error)
    assert.equal(existsSync(join(home, 'launched')), false)
    assert.equal(existsSync(join(home, 'VibeOne-personal-v1')), false)
    assert.doesNotMatch(child.stdout + child.stderr, /unexpected|secret/)
    return child
  }
}

test('Connect opens only the independent client for an explicit HTTPS or loopback origin', (t) => {
  const run = launcher(t)
  for (const [input, target] of [
    ['https://work.example.org:8443/', 'https://work.example.org:8443'],
    ['https://work.example.org:443', 'https://work.example.org'],
    ['http://127.0.0.1:4320', 'http://127.0.0.1:4320'],
    ['http://localhost:80/', 'http://localhost'],
    ['http://[::1]:4320', 'http://[::1]:4320'],
  ]) {
    const res = run(input + '\n')
    assert.equal(res.status, 0, res.stderr)
    assert.equal(launchOrigin(target), target)
    assert.ok(res.stdout.endsWith('CONNECTED=' + target))
  }
})

test('Connect cancels without an address and refuses credentials, paths and nonlocal HTTP', (t) => {
  const run = launcher(t)
  for (const input of ['', '\n']) {
    const res = run(input)
    assert.equal(res.status, 0)
    assert.doesNotMatch(res.stdout, /CONNECTED/)
  }
  for (const input of [
    'http://work.example.org',
    'http://127.0.0.1.remote.test',
    'https://name:secret@example.org',
    'https://example.org/private',
    'https://example.org/?secret',
    'https://example.org#secret',
    'https://example.org:65536',
    'https://example.org:0',
    'https://example.org --no-sandbox',
    'https://example.org\\secret',
    'secret',
    'file:///tmp',
  ]) {
    const res = run(input + '\n')
    assert.equal(res.status, 1, input)
    assert.doesNotMatch(res.stdout, /CONNECTED/)
  }
})

test('all three commands explain how to restore an incomplete optional folder', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'vo incomplete '))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const runtime = join(home, 'runtime')
  const commands = [
    ['Start.command', 'Start Local Web.command'],
    ['Start-with-local-data.command', 'Start Local Web and Keep Data.command'],
    ['Connect.command', 'Connect to Server.command'],
  ]
  for (const [source, name] of commands)
    copyFileSync(new URL(source, import.meta.url), join(home, name))
  for (const state of ['missing', 'link', 'empty']) {
    if (state === 'link') symlinkSync(home, runtime)
    if (state === 'empty') {
      rmSync(runtime)
      mkdirSync(runtime)
    }
    for (const [, name] of commands) {
      const child = spawnSync(join(home, name), [], {
        env: { HOME: home },
        input: '',
        encoding: 'utf8',
        timeout: 2000,
      })
      assert.ifError(child.error)
      assert.equal(child.status, 1)
      assert.match(child.stderr, /VibeOne Connect/)
      assert.doesNotMatch(child.stderr, /ZIP|ENOENT|No such file/)
      assert.equal(child.stdout, '')
      assert.equal(existsSync(join(home, 'VibeOne-personal-v1')), false)
    }
  }
})
