import type { ImageTarget } from '../plugin-sdk/src/delivery.ts'
export type { ImageTarget }
export const packagePattern = /^[a-z0-9][a-z0-9._-]{0,79}$/
const dnsLabel = /^[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?$/
export function dnsName(value: string) {
  return value.length <= 253 && value.split('.').every((part) => dnsLabel.test(part))
}
// Only explicit registries and untagged repository paths. No implicit public registry.
export function validRepository(value: string) {
  const [authority, ...path] = value.split('/')
  if (!authority || !path.length || value.length > 255) return false
  const [host, port, ...extra] = authority.split(':')
  if (!host || (!host.includes('.') && host !== 'localhost') || !dnsName(host) || extra.length)
    return false
  if (port !== undefined && (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535)) return false
  return path.every((part) => /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/.test(part))
}
export function validDigest(value: string) {
  return /^sha256:[a-f0-9]{64}$/.test(value)
}
export function artifactDigest(value: string, name: string) {
  const prefix = 'pkg:oci/' + name + '@sha256'
  const tail = value.slice(prefix.length)
  return value.startsWith(prefix) && /^%3[Aa][0-9a-f]{64}$/.test(tail)
    ? 'sha256:' + tail.slice(3)
    : undefined
}
export function pinnedDigest(value: string, repository: string) {
  const prefix = repository + '@'
  const digest = value.slice(prefix.length)
  return value.startsWith(prefix) && validDigest(digest) ? digest : undefined
}
// Accept convenient forms in the UI only. Signed commands always carry a package URL.
export function toDigest(value: string, target: ImageTarget) {
  const input = value.trim()
  return validDigest(input)
    ? input
    : (artifactDigest(input, target.package) ?? pinnedDigest(input, target.repository))
}
export function asArtifact(digest: string, target: Pick<ImageTarget, 'package'>) {
  if (!validDigest(digest)) throw Error('Expected a sha256 image digest')
  return 'pkg:oci/' + target.package + '@sha256%3A' + digest.slice(7)
}
