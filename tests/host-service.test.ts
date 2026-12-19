import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
  linkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  blankHost,
  hostService,
  invalidHost,
  prepareHost,
  type HostInput,
} from '../packages/contracts/host-values.ts'

const sample: HostInput = { ...blankHost, hostname: 'desk.corp.test', release: 'app-1' }
test('service and reverse proxy fields are strict and cannot select paths or shell syntax', () => {
  for (const kind of ['systemd', 'pm2', 'nginx', 'traefik'] as const) {
    assert.equal(invalidHost({ ...sample, kind }), undefined)
    const international = prepareHost({ ...sample, kind, hostname: 'xn--fiqs8s.test' })
    assert.ok('content' in international && international.content.includes('xn--fiqs8s.test'))
    for (const [field, bad] of [
      [
        'release',
        ['', 'app-', '-a', '1', 'A', '../data', 'a'.repeat(25), '%n', 'a\nExecStart=x', 'app:2'],
      ],
      [
        'hostname',
        [
          'desk',
          'delivery.example',
          'desk.3a',
          'xn--x.corp.test',
          'desk.xn--a',
          'example.net:443',
          '*.test',
          'a.b/',
          '127.0.0.1',
          'a.b\n',
          'a..b',
          'a$b.co',
          'https://app.corp.test',
        ],
      ],
      ['port', ['-1', '01324', '1023', '65536', '9090/', '443', '+4599', '4430;ls']],
    ] as const)
      for (const value of bad)
        assert.equal(invalidHost({ ...sample, kind, [field]: value })?.field, field)
  }
  assert.throws(() => invalidHost({ ...sample, node: '/tmp/node' } as unknown as HostInput))
  assert.throws(() => hostService({ ...sample, kind: 'nginx' }))
  for (const port of ['1024', '65535'])
    assert.equal(invalidHost({ ...sample, release: 'a'.repeat(24), port }), undefined)
})
test('Linux workspace service uses an unprivileged process with an explicit read-write boundary', () => {
  const out = hostService(sample)
  assert.equal(out.file, 'vibeone-app-1.service')
  assert.equal(out.content.match(/^ExecStart=/gm)?.length, 1)
  assert.match(out.content, /^User=vo-app-1$/m)
  assert.match(out.content, /^Environment=VIBEONE_BIND=127\.0\.0\.1$/m)
  assert.match(out.content, /^Environment=VIBEONE_ORIGIN=https:\/\/desk\.corp\.test$/m)
  assert.match(
    out.content,
    /^ExecStart=\/usr\/local\/bin\/node --experimental-strip-types apps\/server\/main.ts --instance \/var\/lib\/vibeone-app-1$/m,
  )
  assert.match(out.content, /^ProtectSystem=strict$/m)
  assert.match(out.content, /^ReadWritePaths=\/var\/lib\/vibeone-app-1\/data$/m)
  assert.match(out.check, /systemd-analyze verify/)
  assert.doesNotMatch(out.content, /--demo|0\.0\.0\.0|EnvironmentFile=|\/bin\/sh/)
})
test('PM2 uses one fork of the actual Node executable with a stop interval and no watch', () => {
  const out = hostService({ ...sample, kind: 'pm2', node: 'system' })
  const { apps } = JSON.parse(out.content)
  assert.equal(out.file, 'vibeone-app-1.pm2.json')
  assert.equal(apps.length, 1)
  const [app] = apps
  assert.equal(app.exec_mode, 'fork')
  assert.equal(app.interpreter, 'none')
  assert.equal(app.instances, 1)
  assert.equal(app.watch, false)
  assert.equal(app.script, '/usr/bin/node')
  assert.equal(app.cwd, '/opt/vibeone-app-1/current')
  assert.deepEqual(app.args, [
    '--experimental-strip-types',
    'apps/server/main.ts',
    '--instance',
    '/var/lib/vibeone-app-1',
  ])
  assert.equal(app.env.VIBEONE_BIND, '127.0.0.1')
  assert.equal(app.env.VIBEONE_ORIGIN, 'https://desk.corp.test')
  assert.ok(app.kill_timeout >= 60000 && app.max_restarts <= 3)
  assert.doesNotMatch(out.check, /pm2 start/)
})
test('host preparation never overwrites a directory and comparison never sources its files', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'vo-host-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const dir = join(temp, 'handoff')
  const args = [
    '--dir',
    dir,
    '--name',
    sample.release,
    '--hostname',
    sample.hostname,
    '--port',
    sample.port,
    '--service',
    sample.kind,
    '--node',
    sample.node,
  ]
  const run = (mode: string, opts = args) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/host-install.ts', mode, ...opts],
      { encoding: 'utf8' },
    )
  assert.equal(run('start').status, 1)
  assert.equal(run('prepare', [...args, '--node', 'system']).status, 1)
  assert.equal(run('prepare').status, 0)
  const { file, content } = hostService(sample)
  const path = join(dir, file)
  assert.equal(statSync(dir).mode & 0o077, 0)
  assert.equal(statSync(path).mode & 0o077, 0)
  assert.equal(readFileSync(path, 'utf8'), content)
  assert.equal(run('prepare').status, 1)
  assert.equal(run('check').status, 0)
  assert.equal(
    run(
      'check',
      args.map((x) => (x === sample.hostname ? 'different.corp.test' : x)),
    ).status,
    1,
  )
  writeFileSync(path, 'not-to-print')
  const wrong = run('check')
  assert.equal(wrong.status, 1)
  assert.doesNotMatch(wrong.stdout + wrong.stderr, /not-to-print/)
  rmSync(path)
  const src = join(temp, 'src')
  writeFileSync(src, content)
  symlinkSync(src, path)
  assert.equal(run('check').status, 1)
  rmSync(path)
  linkSync(src, path)
  assert.equal(run('check').status, 1)
})

test('a single reviewed endpoint generates matching PM2 or systemd and proxy settings', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'vo-host-edge-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  for (const [service, proxy] of [
    ['pm2', 'nginx'],
    ['systemd', 'traefik'],
  ] as const) {
    const dir = join(temp, service)
    const args = [
      '--dir',
      dir,
      '--name',
      sample.release,
      '--hostname',
      sample.hostname,
      '--port',
      sample.port,
      '--service',
      service,
      '--node',
      'local',
      '--proxy',
      proxy,
    ]
    const run = (mode: string, opts = args) =>
      spawnSync(
        process.execPath,
        ['--experimental-strip-types', 'scripts/host-install.ts', mode, ...opts],
        { encoding: 'utf8' },
      )
    assert.equal(
      run(
        'prepare',
        args.map((a) => (a === proxy ? 'other' : a)),
      ).status,
      1,
    )
    assert.equal(run('prepare').status, 0)
    assert.equal(run('check').status, 0)
    for (const kind of [service, proxy]) {
      const output = prepareHost({ ...sample, kind })
      assert.ok('file' in output)
      assert.equal(readFileSync(join(dir, output.file), 'utf8'), output.content)
      assert.match(output.content, /desk\.corp\.test/)
      if (kind === proxy)
        writeFileSync(join(dir, output.file), output.content.replace('4318', '4001'))
    }
    assert.equal(run('check').status, 1)
  }
})
