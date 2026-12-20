import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readPlan } from '../apps/runner/plan.ts'
import type { WorkerPlan } from '../packages/contracts/worker-setup.ts'

const root = '/etc/vibeone-worker'
const work = '/var/lib/vibeone-worker'
const modes = ['check', 'probe', 'worker'] as const
const options = {
  from: { type: 'string' },
  dir: { type: 'string' },
  project: { type: 'string' },
  origin: { type: 'string' },
  engines: { type: 'string' },
  access: { type: 'string' },
  'private-ca': { type: 'boolean' },
  'share-diff': { type: 'boolean' },
  'system-node': { type: 'boolean' },
} as const
class Invalid extends Error {}

function selection() {
  const { values: v, tokens } = parseArgs({ options, tokens: true })
  if (tokens.length !== Object.keys(v).length || !v.dir?.trim() || !v.from?.trim()) throw Error()
  let plan: WorkerPlan
  try {
    plan = readPlan(v.from)
  } catch {
    throw new Invalid('Check the reviewed worker file.')
  }
  if (plan.demo) throw new Invalid('Demo plans cannot authorize worker services.')
  // Origins are also canonicalized by the plan schema. Restrict the unit grammar further.
  if (
    !/^https:\/\/[a-z0-9.:[\]_-]+$/.test(plan.origin) ||
    plan.origin !== v.origin ||
    plan.project !== v.project
  )
    throw new Invalid('Check the project and the exact HTTPS origin.')
  const engines = plan.engines.slice().sort()
  if (
    v.engines?.split(',').sort().join(',') !== engines.join(',') ||
    v.access !== (plan.readOnly ? 'read-only' : 'workspace-write')
  )
    throw new Invalid('Check the engine selection and access mode.')
  return {
    plan: { ...plan, engines },
    dir: v.dir,
    privateCa: !!v['private-ca'],
    diff: !!v['share-diff'],
    systemNode: !!v['system-node'],
  }
}
function service(
  settings: ReturnType<typeof selection>,
  mode: (typeof modes)[number],
  pin: string,
) {
  const { plan, systemNode, privateCa, diff } = settings
  const offline = mode === 'check',
    live = mode === 'worker'
  const credentials = [
    ['runner', 'VIBEONE_RUNNER_TOKEN'],
    ...plan.engines.map((e) => [e, e === 'codex' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY']),
  ]
  const binary = systemNode ? '/usr/bin/node' : '/usr/local/bin/node'
  const flags = live ? '' : ' --' + mode
  const name = live
    ? 'Worker (may start billable SDK tasks)'
    : offline
      ? 'Offline workspace check'
      : 'Read-only platform check'
  const clean = [
    'NODE_OPTIONS',
    'NODE_PATH',
    'VIBEONE_ORIGIN_FILE',
    'VIBEONE_PROJECT_FILE',
    'VIBEONE_REPOSITORY_FILE',
    'VIBEONE_CHECKOUTS_FILE',
    'VIBEONE_SHARE_DIFF_FILE',
    'VIBEONE_RUNNER_TOKEN',
    'OPENAI_API_KEY',
    'ANTHROPIC_API_KEY',
  ]
  if (!privateCa || offline) clean.push('NODE_EXTRA_CA_CERTS')
  if (!plan.engines.includes('codex')) clean.push('OPENAI_API_KEY_FILE')
  if (!plan.engines.includes('claude')) clean.push('ANTHROPIC_API_KEY_FILE')
  return [
    '[Unit]',
    'Description=VibeOne ' + plan.project + ' ' + name,
    ...(!offline ? ['Wants=network-online.target', 'After=network-online.target'] : []),
    '',
    '[Service]',
    'Type=' + (live ? 'exec' : 'oneshot'),
    'User=vibeone-worker',
    'Group=vibeone-worker',
    'WorkingDirectory=/opt/vibeone-worker',
    'UMask=0077',
    'NoNewPrivileges=yes',
    'CapabilityBoundingSet=',
    'PrivateTmp=yes',
    'PrivateDevices=yes',
    'ProtectHome=yes',
    'ProtectSystem=strict',
    'ProtectKernelTunables=yes',
    'ProtectKernelModules=yes',
    'ProtectControlGroups=yes',
    'LimitCORE=0',
    'ReadWritePaths=' + work,
    ...(offline ? ['PrivateNetwork=yes'] : []),
    'Environment=PATH=/usr/local/bin:/usr/bin:/bin',
    'Environment=VIBEONE_REPOSITORY=/srv/vibeone-repository',
    'Environment=VIBEONE_CHECKOUTS=' + work + '/checkouts',
    'Environment=VIBEONE_ORIGIN=' + plan.origin,
    'Environment=VIBEONE_PROJECT=' + plan.project,
    'Environment=VIBEONE_SHARE_DIFF=' + (diff ? '1' : '0'),
    ...(privateCa && !offline
      ? ['Environment=NODE_EXTRA_CA_CERTS=' + root + '/platform-ca.pem']
      : []),
    ...credentials.flatMap(([file, key]) => [
      'LoadCredential=' + file + ':' + root + '/secrets/' + file,
      'Environment=' + key + '_FILE=%d/' + file,
    ]),
    'UnsetEnvironment=' + clean.join(' '),
    'ExecStart=' +
      binary +
      ' --experimental-strip-types apps/runner/main.ts' +
      flags +
      ' --from ' +
      root +
      '/worker.json --plan-sha256 ' +
      pin,
    'Restart=no',
    'KillMode=mixed',
    'TimeoutStartSec=180',
    'TimeoutStopSec=90',
    ...(live ? ['', '[Install]', 'WantedBy=multi-user.target'] : []),
    '',
  ].join('\n')
}

try {
  const settings = selection()
  const plan = JSON.stringify(settings.plan, null, 2) + '\n'
  const sha256 = createHash('sha256').update(plan).digest('hex')
  const files = modes.map(
    (mode) =>
      [
        mode === 'worker' ? 'vibeone-worker.service' : 'vibeone-worker-' + mode + '.service',
        service(settings, mode, sha256),
      ] as const,
  )
  try {
    mkdirSync(settings.dir, { mode: 0o700 })
    const save = (name: string, contents: string) =>
      writeFileSync(join(settings.dir, name), contents, { flag: 'wx', mode: 0o600 })
    for (const [name, contents] of files) save(name, contents)
    save('worker.json', plan)
  } catch {
    throw new Invalid('Use a new private output directory. Do not install partial output.')
  }
  console.info(
    JSON.stringify({
      project: settings.plan.project,
      engines: settings.plan.engines,
      access: settings.plan.readOnly ? 'read-only' : 'workspace-write',
      shareDiff: settings.diff,
      privateCa: settings.privateCa,
      planSha256: sha256,
      units: files.map(([name]) => name),
      installed: false,
      started: false,
    }),
  )
} catch (e) {
  console.error(
    e instanceof Invalid
      ? e.message
      : 'Use worker:systemd -- --from FILE --project ID --origin HTTPS_ORIGIN --engines codex,claude --access read-only|workspace-write --dir NEW [--system-node] [--share-diff] [--private-ca].',
  )
  process.exitCode = 1
}
