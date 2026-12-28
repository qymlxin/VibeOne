import { signedRequest, type CloudEvent } from '../../packages/plugin-sdk/src/events.ts'

export async function deliver(url: string, secret: string, event: CloudEvent) {
  const response = await fetch(url, {
    method: 'POST',
    ...signedRequest(event, secret),
    signal: AbortSignal.timeout(12000),
    redirect: 'error',
  })
  await response.body?.cancel()
  return response.status
}
export { limitedText } from '../../packages/contracts/http.ts'

// Scan bounded input before JSON.parse can collapse duplicate keys.
export function assertUniqueJsonKeys(source: string) {
  const stack: Set<string>[] = []
  for (let i = 0; i < source.length; i++) {
    const part = source[i]
    if (part === '{' || part === '[') {
      if (stack.length >= 32) throw Error('depth')
      stack.push(new Set())
    } else if (part === '}' || part === ']') stack.pop()
    else if (part === '"') {
      const start = i
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === '\\') i++
      }
      if (i >= source.length) throw Error('quote')
      const end = i + 1
      while (i + 1 < source.length && /\s/.test(source[i + 1]!)) i++
      if (source[i + 1] !== ':') continue
      const names = stack.at(-1)
      const name = JSON.parse(source.slice(start, end)) as string
      if (!names || names.has(name)) throw Error('duplicate')
      names.add(name)
    }
  }
}
