import { limitedText } from '../../packages/contracts/http.ts'
import { deploymentReceipt } from '../../packages/plugin-sdk/src/delivery.ts'
import type { Destination, Secrets } from './settings.ts'
import { Conflict, type Entry, type Journal } from './journal.ts'

export function receipts(
  spec: Pick<Destination, 'project' | 'environment' | 'workspace'>,
  secrets: Secrets,
  journal: Journal,
  send: typeof fetch,
  route: string,
) {
  const callback = spec.workspace + '/api/hooks/' + spec.project + '/receipts/' + spec.environment
  async function post(entry: Entry) {
    if (entry.state !== 'receipt' || !entry.report) throw new Conflict('No recorded receipt')
    try {
      const response = await send(callback, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + secrets().receiptKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(entry.report),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      const result = JSON.parse(await limitedText(response, 16384))
      if (
        result?.id !== entry.job.requirement ||
        (!Number.isSafeInteger(result.version) && result.duplicate !== true)
      )
        return entry
    } catch {
      return entry
    }
    return journal.move(entry, { state: 'settled' })
  }
  function finish(entry: Entry, success: boolean, detail: string, appliedIdentity?: string) {
    const report = deploymentReceipt(entry.job, success, route + ' · ' + detail)
    return post(
      journal.move(entry, {
        state: 'receipt',
        report,
        ...(appliedIdentity ? { appliedIdentity } : {}),
      }),
    )
  }
  function hold(entry: Entry) {
    return entry.state === 'uncertain' ? entry : journal.move(entry, { state: 'uncertain' })
  }
  return { post, finish, hold }
}
