import { dnsName, validDigest, validRepository } from './images.ts'
export const blankInstall = {
  method: 'compose',
  release: 'vibeone',
  hostname: '',
  image: '',
  port: '4318',
  namespace: 'vibeone',
  settings: 'vibeone-settings',
  credentials: 'vibeone-credentials',
  claim: 'vibeone-data',
  revision: 'v1',
  pullSecret: '',
  edge: 'internal',
  className: '',
  tlsSecret: '',
  gateway: '',
  listener: '',
}
export type InstallDraft = typeof blankInstall
export type Field = keyof InstallDraft
export type Output = { file: string; content: string; check: string }
const exampleImage = 'registry.example/team/vibeone@sha256:' + 'a'.repeat(64)
export function exampleInstall(method: string): InstallDraft {
  return {
    ...blankInstall,
    method,
    hostname: 'delivery.example',
    image: exampleImage,
    edge: method === 'helm' ? 'gateway' : 'internal',
    gateway: 'company-edge',
    listener: 'https',
  }
}
const name = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/
export const validHostPort = (value: string) =>
  /^[1-9][0-9]{3,4}$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535
export function validInstallSite(v: string) {
  if (
    typeof v !== 'string' ||
    v === 'delivery.example' ||
    v !== v.trim() ||
    !v.includes('.') ||
    !dnsName(v) ||
    !/^[a-z]/.test(v.split('.').at(-1) ?? '')
  )
    return false
  // Chromium can skip IDNA processing for all-ASCII input. UTS #46 maps U+3002
  // to a dot, so this local round trip validates xn-- labels without changing the output.
  const domain = /(?:^|\.)xn--/.test(v) ? v.replace('.', '\u3002') : v
  try {
    return new URL('https://' + domain).hostname === v
  } catch {
    return false
  }
}
const published = /^vibeone:\d+\.\d+\.\d+-[a-f0-9]{12}(-(arm64|amd64))?$/
export function prepareInstall(d: InstallDraft): Output | { field: Field; error: string } {
  const compose = d.method === 'compose'
  const error = (field: Field, error: string) => ({ field, error })
  if (!['compose', 'helm'].includes(d.method)) return error('method', '请选择安装方式。')
  if (!name.test(d.release) || d.release.length > 53 || !/^[a-z]/.test(d.release))
    return error(
      'release',
      '实例名称请以小写字母开头，最长 53 位，仅用小写字母、数字与中间连字符。',
    )
  if (!validInstallSite(d.hostname))
    return error('hostname', '请填写实际站点域名，不含协议、端口、路径或通配符。')
  const [repo, digest, ...extra] = d.image.split('@')
  if (
    extra.length ||
    d.image !== d.image.trim() ||
    d.image === exampleImage ||
    (!(compose && published.test(d.image)) &&
      !(
        repo &&
        validRepository(repo) &&
        digest &&
        validDigest(digest) &&
        !repo.startsWith('registry.example/')
      ))
  )
    return error(
      'image',
      compose
        ? '请输入交付包内的准确镜像标签，或包含仓库和摘要的完整镜像引用。'
        : '请填写完整镜像仓库和 sha256 摘要，不能用标签或示例地址。',
    )
  if (compose) {
    if (!validHostPort(d.port)) return error('port', '请输入 1024 至 65535 之间的本机端口。')
    const file = d.release + '.compose.env'
    return {
      file,
      content:
        'VIBEONE_IMAGE=' +
        d.image +
        '\nVIBEONE_ORIGIN=https://' +
        d.hostname +
        '\nVIBEONE_HOST_PORT=' +
        d.port +
        '\n',
      check: 'docker compose --env-file ./' + file + ' -p ' + d.release + ' -f compose.yaml config',
    }
  }
  for (const field of [
    'namespace',
    'settings',
    'credentials',
    'claim',
    'revision',
    'pullSecret',
  ] as const) {
    if (!d[field] && field === 'pullSecret') continue
    if (!name.test(d[field])) return error(field, '请用 1 至 63 位小写字母、数字和中间连字符。')
  }
  let route: Record<string, string> = { kind: d.edge }
  if (d.edge === 'ingress') {
    if (!name.test(d.className)) return error('className', '请填写已有的 Ingress 类名。')
    if (!name.test(d.tlsSecret) || d.tlsSecret === d.credentials || d.tlsSecret === d.pullSecret)
      return error('tlsSecret', '请填写单独的 TLS Secret 名称。')
    route = { ...route, className: d.className, tlsSecret: d.tlsSecret }
  } else if (d.edge === 'gateway') {
    if (!name.test(d.gateway)) return error('gateway', '请填写同一命名空间内已有的网关名称。')
    if (!name.test(d.listener)) return error('listener', '请填写该网关对应的 HTTPS 监听器名称。')
    route = { ...route, gateway: d.gateway, listener: d.listener }
  } else if (d.edge !== 'internal') return error('edge', '请选择入口类型。')
  if (d.pullSecret === d.credentials) return error('pullSecret', '请指定独立的镜像拉取 Secret。')
  const { hostname, image, settings, credentials, claim, revision, pullSecret } = d
  const file = d.release + '.values.json'
  return {
    file,
    content:
      JSON.stringify(
        { hostname, image, settings, credentials, claim, revision, pullSecret, route },
        null,
        2,
      ) + '\n',
    check:
      'helm template ' +
      d.release +
      ' ./deploy/helm/vibeone --namespace ' +
      d.namespace +
      ' -f ./' +
      file,
  }
}
