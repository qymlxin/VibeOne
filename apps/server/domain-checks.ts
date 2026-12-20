import { Resolver } from 'node:dns/promises'
import tls, { type SecureContext } from 'node:tls'
import type { TcpNetConnectOpts } from 'node:net'
import type { X509Certificate } from 'node:crypto'
import type { Probe } from '../../packages/contracts/model.ts'
import {
  certificateDays,
  domainName,
  type DnsRecord,
  dnsRecord,
  expectedAnswers,
  canonicalAnswer,
  wholeDaysLeft,
} from '../../packages/contracts/domain-health.ts'

type Reading = Pick<Probe, 'status' | 'summary' | 'domain'>
const unknown = (summary: string): Reading => ({ status: 'unknown', summary })
const unhealthy = (summary: string): Reading => ({ status: 'unhealthy', summary })
const deadline = 5000

// One immutable trust policy per server process, shared by all projects.
let trust: SecureContext | undefined
function trustContext() {
  return (trust ??= tls.createSecureContext({
    ca: [...new Set([...tls.getCACertificates(), ...tls.getCACertificates('system')])],
    minVersion: 'TLSv1.2',
  }))
}
function handshakeFailure(code?: string): Reading {
  switch (code) {
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
    case 'ERR_TLS_CERT_ALTNAME_FORMAT':
      return unhealthy('TLS · 证书与域名不匹配')
    case 'CERT_HAS_EXPIRED':
      return unhealthy('TLS · 证书已过期')
    case 'CERT_NOT_YET_VALID':
      return unhealthy('TLS · 证书尚未生效')
    case 'CERT_REVOKED':
      return unhealthy('TLS · 证书已吊销')
    case 'ETIMEDOUT':
      return unknown('TLS · 连接超时')
  }
  if (
    code &&
    /^(?:CERT_|ERR_TLS_CERT_|UNABLE_TO_(?:GET_ISSUER_CERT|VERIFY_LEAF_SIGNATURE)|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|INVALID_CA|INVALID_PURPOSE|PATH_LENGTH_EXCEEDED|CA_MD_TOO_WEAK|EE_KEY_TOO_SMALL)/.test(
      code,
    )
  )
    return unhealthy('TLS · 证书链未通过信任校验')
  return unknown('TLS · 连接或握手失败')
}
const unreadable = 'TLS · 无法读取有效的证书信息'
function lifetime(leaf: X509Certificate | undefined, minDays: number): Reading {
  if (!leaf) return unknown(unreadable)
  const now = Date.now()
  let ends = Infinity
  let cert: X509Certificate | undefined = leaf
  for (let depth = 0; cert; depth++) {
    if (depth >= 16) return unknown(unreadable)
    if (depth && cert.checkIssued(cert) && cert.verify(cert.publicKey)) break
    const from = cert.validFromDate.getTime(),
      to = cert.validToDate.getTime()
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return unknown(unreadable)
    if (from > now) return handshakeFailure('CERT_NOT_YET_VALID')
    ends = Math.min(ends, to)
    cert = cert.issuerCertificate
  }
  if (ends <= now) return handshakeFailure('CERT_HAS_EXPIRED')
  const days = wholeDaysLeft(ends, now)
  const expiresAt = new Date(ends).toISOString()
  const until = expiresAt.slice(0, 19).replace('T', ' ')
  return {
    status: days >= minDays ? 'healthy' : 'unhealthy',
    ...(days >= minDays
      ? { domain: { type: 'tls', minDays, remainingDays: days, expiresAt } }
      : {}),
    summary: 'TLS · 剩余 ' + days + ' 天 · 要求 ≥ ' + minDays + ' 天 · ' + until + ' UTC 到期',
  }
}

export function inspectCertificate(binding: { host: string; minDays: number }): Promise<Reading> {
  const host = domainName.safeParse(binding.host).data
  if (!host || !certificateDays.safeParse(binding.minDays).success)
    return Promise.resolve(unknown('TLS · 检查策略无效'))
  return new Promise((resolve) => {
    let socket: tls.TLSSocket
    try {
      const target: TcpNetConnectOpts = { host: host + '.', port: 443, autoSelectFamily: false }
      socket = tls.connect({
        ...target,
        servername: host,
        secureContext: trustContext(),
        checkServerIdentity: tls.checkServerIdentity,
        rejectUnauthorized: true,
      })
    } catch {
      resolve(unknown('TLS · 无法建立受信连接'))
      return
    }
    let finished = false
    const timer = setTimeout(() => finish(handshakeFailure('ETIMEDOUT')), deadline)
    function finish(sample: Reading) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket.destroy()
      resolve(sample)
    }
    socket.once('error', (error: NodeJS.ErrnoException) => finish(handshakeFailure(error.code)))
    socket.once('close', () => finish(handshakeFailure()))
    socket.once('secureConnect', () => {
      try {
        finish(
          socket.authorized
            ? lifetime(socket.getPeerX509Certificate(), binding.minDays)
            : unhealthy('TLS · 证书链未通过信任校验'),
        )
      } catch {
        finish(unknown(unreadable))
      }
    })
  })
}

type DomainRecords = { host: string; record: DnsRecord; expected: string[] }
export async function inspectRecords(binding: DomainRecords): Promise<Reading> {
  const host = domainName.safeParse(binding.host).data
  const record = dnsRecord.safeParse(binding.record).data
  const expected = host && record && expectedAnswers(host, record, binding.expected)
  if (!host || !record || !expected) return unknown('DNS · 检查策略无效')
  const label = 'DNS ' + record + ' · '
  // The resolver is private to one check. Its deadline cannot cancel another project.
  const resolver = new Resolver({ timeout: deadline, tries: 1 })
  const timer = setTimeout(() => resolver.cancel(), deadline)
  try {
    const response = await resolver.resolve(host + '.', record)
    if (!response.length) return unhealthy(label + '记录不存在')
    const answers = new Set<string>()
    for (const value of response) {
      const canonical = canonicalAnswer(record, value)
      if (!canonical) return unknown(label + '无法识别解析结果')
      answers.add(canonical)
    }
    const matched = expected.filter((value) => answers.has(value)).length
    const missing = expected.length - matched,
      added = answers.size - matched
    if (missing || added)
      return unhealthy(
        label + '预期 ' + expected.length + ' 条 · 缺少 ' + missing + ' 条 · 新增 ' + added + ' 条',
      )
    return {
      status: 'healthy',
      summary: label + expected.length + ' 条记录与预期一致',
      domain: { type: 'dns', record, matched },
    }
  } catch (error) {
    switch ((error as NodeJS.ErrnoException)?.code) {
      case 'ENOTFOUND':
        return unhealthy(label + '域名不存在')
      case 'ENODATA':
        return unhealthy(label + '记录不存在')
      case 'ECANCELLED':
      case 'ETIMEOUT':
      case 'ETIMEDOUT':
        return unknown(label + '解析超时')
      case 'EREFUSED':
        return unknown(label + '解析请求被拒绝')
      case 'EBADRESP':
        return unknown(label + '无法识别解析结果')
      default:
        return unknown(label + '解析服务不可用')
    }
  } finally {
    clearTimeout(timer)
  }
}
