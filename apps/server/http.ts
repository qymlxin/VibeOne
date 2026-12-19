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
export async function limitedText(response: Response, limit = 1024 * 1024): Promise<string> {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get('content-length') || 0) > limit
  ) {
    await response.body?.cancel()
    throw Error('Invalid upstream response')
  }
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > limit) throw Error('Response too large')
      parts.push(value)
    }
    return Buffer.concat(parts).toString('utf8')
  } finally {
    await reader.cancel()
  }
}
