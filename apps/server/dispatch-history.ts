import { z } from 'zod'
import type { Release, Requirement } from '../../packages/contracts/model.ts'
import type { Context } from './context.ts'

// A cancelled pending webhook has never been handed to the network. Confirm the
// exact pre-send record and its matching audit entry before allowing rework to proceed.
const unsent = z.strictObject({
  id: z.uuid(),
  action: z.literal('deploy'),
  state: z.literal('cancelled'),
  at: z.iso.datetime(),
  cancelledAt: z.iso.datetime(),
  actor: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }),
})
function cancelledBeforeSend({ store, project }: Context, id: string, release: Release) {
  if (
    release.delivery !== 'webhook' ||
    release.state !== 'rejected' ||
    release.attempts.length !== 1 ||
    release.previous !== undefined ||
    release.observed !== undefined ||
    release.observations !== undefined ||
    release.supplement !== undefined ||
    release.rollbackReason !== undefined ||
    release.rollbackBy !== undefined
  )
    return false
  const result = unsent.safeParse(release.attempts[0])
  if (!result.success) return false
  const attempt = result.data
  if (Date.parse(attempt.cancelledAt) < Date.parse(attempt.at)) return false
  const history = store.db
    .prepare(
      "SELECT at,type,json_extract(actor,'$.id') actor FROM audit WHERE project=? AND requirement=? AND subject=? LIMIT 2",
    )
    .all(project.id, id, attempt.id)
  const entry = history[0]
  return (
    history.length === 1 &&
    entry?.type === 'release.cancelled' &&
    entry.actor === 'pipeline' &&
    Date.parse(String(entry.at)) >= Date.parse(attempt.cancelledAt)
  )
}

export function hasDispatch(ctx: Context, item: Requirement) {
  return item.releases.some((r) => r.attempts.length > 0 && !cancelledBeforeSend(ctx, item.id, r))
}
