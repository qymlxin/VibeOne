import { dnsName } from './images.ts'

export function validDraftEndpoint(value: string) {
  let u: URL
  try {
    u = new URL(value)
  } catch {
    return false
  }
  return (
    u.href === value &&
    u.protocol === 'https:' &&
    u.port !== '0' &&
    (dnsName(u.hostname) || u.hostname.startsWith('[')) &&
    !u.username &&
    !u.password &&
    !/[?#\\%\s]/.test(value) &&
    /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?$/.test(u.pathname)
  )
}
