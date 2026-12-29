import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('source startup keeps the local workspace private and only initializes once', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo launch-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'personal data')
  const cwd = join(root, 'checkout')
  const target = join(cwd, 'crates/local-host/target/debug')
  mkdirSync(target, { recursive: true })
  mkdirSync(home)
  const script = resolve('scripts/chat-start.sh')
  const run = (HOME, ...args) =>
    spawnSync('sh', [script, ...args], {
      cwd,
      encoding: 'utf8',
      env: {
        HOME,
        PATH: root + ':/usr/bin:/bin',
        CHAT_CONFIG: 'invalid',
        CHAT_DATABASE_URL: 'invalid',
        CHAT_WEB: 'invalid',
        CHAT_ORIGIN: 'invalid',
        CHAT_LISTEN: '0.0.0.0:8000',
        CHAT_OWNER: 'VIBEONE_TEST_SECRET',
        CHAT_NODE: 'VIBEONE_TEST_SECRET',
      },
    })
  for (const invalid of ['', '/', '.', cwd, target]) assert.equal(run(invalid).status, 2)
  assert.equal(run(home, '--demo').status, 2)
  const executable = (file, content) =>
    writeFileSync(file, '#!/bin/sh\nset -eu\n' + content + '\n', { mode: 0o700 })
  executable(
    join(root, 'npm'),
    `test "$*" = "run build:chat"
mkdir -p apps/web/chat/dist/assets/apps
touch apps/web/chat/dist/assets/apps/catalog.json apps/web/chat/dist/index.html
echo built`,
  )
  executable(join(root, 'cargo'), 'test "$1" = build')
  executable(
    join(target, 'vibeone-local'),
    `if env | grep -qE 'invalid|VIBEONE_TEST_SECRET'; then exit 3; fi
test "$#" = 2
case "$1" in
  init) mkdir "$2"; echo initialized ;;
  serve)
    test "$CHAT_LISTEN" = 127.0.0.1:4320
    test "$CHAT_WEB" = "$PWD/apps/web/chat/dist"
    test -d "$2"
    echo served ;;
  *) exit 4 ;;
esac`,
  )
  const first = run(home)
  assert.equal(first.status, 0, first.stderr)
  assert.ok(first.stdout.includes(join(home, 'VibeOne-local-v1/owner.key')))
  assert.match(first.stdout, /^built\ninitialized\n.*\nserved\n$/)
  assert.doesNotMatch(first.stdout + first.stderr, /invalid|VIBEONE_TEST_SECRET|node\.key/)
  const second = run(home)
  assert.equal(second.status, 0, second.stderr)
  assert.match(second.stdout, /served/)
  assert.doesNotMatch(second.stdout, /built|initialized/)
})
