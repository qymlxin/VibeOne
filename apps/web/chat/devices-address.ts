// Browser URL parsing normalizes alternate IPv4 notation and compressed IPv6.
// Never resolve a name or probe a network to decide whether to show the address.
export function localDeviceHost(hostname: string) {
  const name = hostname.toLowerCase().replace(/\.$/, '')
  return (
    /(?:^|\.)(?:localhost(?:\.localdomain)?|localhost6(?:\.localdomain6)?|ip6-localhost|ip6-loopback)$/.test(
      name,
    ) ||
    /^(?:0|127)(?:\.\d{1,3}){3}$/.test(name) ||
    /^\[::(?:1|(?:ffff:)?(?:7f[\da-f]{2}|0):[\da-f]{1,4})?\]$/.test(name)
  )
}

// Only the canonical origin is input. Never accept a link or a redirect.
export function deviceAddress(origin: string, secure: boolean): string | undefined {
  if (!secure || origin.length > 270) return
  try {
    const url = new URL(origin)
    if (
      url.protocol !== 'https:' ||
      url.origin !== origin ||
      url.port === '0' ||
      localDeviceHost(url.hostname)
    )
      return
    if (!url.hostname.startsWith('[')) {
      const name = url.hostname.replace(/\.$/, '')
      if (
        name.length > 253 ||
        name.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
      )
        return
    }
    return origin + '/'
  } catch {
    return
  }
}
