import type { Output } from '../../packages/contracts/install-values.ts'
export type HostInput = {
  kind: 'systemd' | 'pm2' | 'nginx' | 'traefik'
  release: string
  port: string
  hostname: string
  node: 'local' | 'system'
}
export type HostFailure = { field: 'release' | 'hostname' | 'port'; error: string }
export const blankHost: HostInput = {
  kind: 'systemd',
  release: 'shop',
  port: '4318',
  hostname: '',
  node: 'local',
}
export function mock(data: HostInput): Output | HostFailure {
  if (!/^[a-z][a-z0-9-]{0,23}$/.test(data.release))
    return { field: 'release', error: '请核对实例名称。' }
  if (!/^[1-9][0-9]{3,4}$/.test(data.port) || Number(data.port) > 65535 || Number(data.port) < 1024)
    return { field: 'port', error: '请核对端口。' }
  if (!/^[a-z0-9.]+\.[a-z]+$/.test(data.hostname))
    return { field: 'hostname', error: '请填写站点域名。' }
  return {
    file: 'example-' + data.kind + '.txt',
    content: [
      '原型演练 · 不可用于部署',
      data.kind,
      'https://' + data.hostname,
      '127.0.0.1:' + data.port,
      data.release,
    ].join('\n'),
    check: '演练模式 · 无主机命令',
  }
}
