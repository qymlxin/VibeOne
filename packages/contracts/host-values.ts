import { prepareHostProxy } from './host-proxy.ts'
import { validHostPort, validInstallSite, type Output } from './install-values.ts'

export type HostInput = {
  kind: 'systemd' | 'pm2' | 'nginx' | 'traefik'
  release: string
  port: string
  hostname: string
  node: 'local' | 'system'
}

export type HostFailure = { field: 'release' | 'port' | 'hostname'; error: string }
export const blankHost: HostInput = {
  kind: 'systemd',
  release: 'vibeone',
  port: '4318',
  hostname: '',
  node: 'local',
}

export function invalidHost(d: HostInput): HostFailure | undefined {
  if (
    !['systemd', 'pm2', 'nginx', 'traefik'].includes(d.kind) ||
    !['local', 'system'].includes(d.node)
  )
    throw Error('Choose one supported host target and Node.js path')
  if (typeof d.release !== 'string' || !/^[a-z](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(d.release))
    return {
      field: 'release',
      error: '实例名称请以小写字母开头，最多 24 位，仅用小写字母、数字和中间连字符。',
    }
  if (typeof d.port !== 'string' || !validHostPort(d.port))
    return { field: 'port', error: '请输入 1024 至 65535 之间的本机端口。' }
  if (typeof d.hostname !== 'string' || !validInstallSite(d.hostname))
    return { field: 'hostname', error: '请填写实际站点域名，不含协议、端口、路径或通配符。' }
}

export function hostService(input: HostInput): Output {
  if (invalidHost(input) || !['systemd', 'pm2'].includes(input.kind))
    throw Error('Invalid host service')
  const { release, hostname, port, node } = input
  const name = 'vibeone-' + release
  const user = 'vo-' + release
  const cwd = '/opt/' + name + '/current'
  const dir = '/var/lib/' + name
  const binary = node === 'local' ? '/usr/local/bin/node' : '/usr/bin/node'
  const args = ['--experimental-strip-types', 'apps/server/main.ts', '--instance', dir]
  const origin = 'https://' + hostname
  const check =
    'node --experimental-strip-types scripts/host-install.ts check --dir ./handoff --service ' +
    input.kind +
    ' --name ' +
    release +
    ' --hostname ' +
    hostname +
    ' --port ' +
    port +
    ' --node ' +
    node
  if (input.kind === 'pm2') {
    const app = {
      name,
      cwd,
      script: binary,
      interpreter: 'none',
      args,
      exec_mode: 'fork',
      instances: 1,
      watch: false,
      kill_timeout: 75000,
      restart_delay: 5000,
      min_uptime: 20000,
      max_restarts: 3,
      env: {
        NODE_ENV: 'production',
        NODE_OPTIONS: '',
        NODE_PATH: '',
        VIBEONE_BIND: '127.0.0.1',
        VIBEONE_PORT: port,
        VIBEONE_ORIGIN: origin,
      },
    }
    return {
      file: name + '.pm2.json',
      content: JSON.stringify({ apps: [app] }, null, 2) + '\n',
      check,
    }
  }
  const file = name + '.service'
  const content = [
    '[Unit]',
    'Description=VibeOne workspace ' + release,
    'Wants=network-online.target',
    'After=network-online.target',
    'StartLimitIntervalSec=120',
    'StartLimitBurst=3',
    '',
    '[Service]',
    'Type=exec',
    'User=' + user,
    'Group=' + user,
    'UMask=0077',
    'WorkingDirectory=' + cwd,
    'Environment=NODE_ENV=production',
    'Environment=VIBEONE_BIND=127.0.0.1',
    'Environment=VIBEONE_ORIGIN=' + origin,
    'Environment=VIBEONE_PORT=' + port,
    'UnsetEnvironment=NODE_OPTIONS NODE_PATH VIBEONE_CONFIG VIBEONE_DATA_DIR VIBEONE_SECRETS_DIR',
    'ExecStart=' + binary + ' ' + args.join(' '),
    'Restart=on-failure',
    'RestartSec=5',
    'TimeoutStopSec=75',
    'LimitCORE=0',
    'NoNewPrivileges=yes',
    'ProtectSystem=strict',
    'ProtectHome=yes',
    'PrivateTmp=yes',
    'PrivateDevices=yes',
    'ProtectKernelTunables=yes',
    'ProtectKernelModules=yes',
    'ProtectKernelLogs=yes',
    'ProtectControlGroups=yes',
    'RestrictSUIDSGID=yes',
    'CapabilityBoundingSet=',
    'RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6',
    'ReadWritePaths=' + dir + '/data',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n')
  return { file, content, check: check + ' && systemd-analyze verify ./handoff/' + file }
}

export function prepareHost(input: HostInput): Output | HostFailure {
  const error = invalidHost(input)
  if (error) return error
  const { kind, release, hostname, port } = input
  return kind === 'nginx' || kind === 'traefik'
    ? prepareHostProxy({ proxy: kind, release, hostname, port })
    : hostService(input)
}
