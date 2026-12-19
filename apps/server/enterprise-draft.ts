import {
  draftEndpoint,
  intakeDraftRequest,
  intakeDraftResponse,
  type DraftPayload,
} from '../../packages/contracts/intake-drafts.ts'
import { limitedText } from './http.ts'

const json = /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i

// No SDK, tooling, credentials or project identifiers from a coding runner reach this service.
export async function enterpriseDraft(
  endpoint: string,
  credential: string,
  input: DraftPayload,
  send: typeof fetch = fetch,
) {
  const payload = intakeDraftRequest.parse(input)
  const res = await send(draftEndpoint.parse(endpoint), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + credential,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(45_000),
  })
  if (res.status !== 200 || !json.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel()
    throw Error('Unexpected draft response')
  }
  const result = intakeDraftResponse.parse(JSON.parse(await limitedText(res, 256 * 1024)))
  if (
    result.request !== payload.request ||
    result.references?.some((row) => row.some((n) => n > payload.messages.length))
  )
    throw Error('Draft response does not match the reviewed request')
  return result
}
