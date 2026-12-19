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
