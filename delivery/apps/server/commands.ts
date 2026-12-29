import { command, type Command, type Applied } from '../../packages/contracts/commands.ts'
import { actor, requireNotWithdrawn, type Context } from './context.ts'
import { conflict } from './errors.ts'
import { authorize, digest } from './config.ts'
import { changeDependency } from './dependencies.ts'
import { changeWithdrawal } from './withdrawal.ts'
import { handoverWork } from './ownership.ts'
import { triage } from './intake.ts'
import { commitTickets } from './ticket-imports.ts'
import { work } from './work.ts'
import type { Runs } from './runs.ts'
import { releaseCommand } from './releases.ts'
import { controlMonitor } from './monitor.ts'
import { acknowledge } from './notifications.ts'
import { iterationCommand } from './iterations.ts'
import { authorizeAction } from './incident-review.ts'
import { incidentCommand } from './incidents.ts'

export function setFavorite({ store, project, member }: Context, id: string, active: boolean) {
  store.get(project.id, 'requirement', id)
  const sql = active
    ? 'INSERT OR IGNORE INTO favorites(project,member,requirement) VALUES(?,?,?)'
    : 'DELETE FROM favorites WHERE project=? AND member=? AND requirement=?'
  store.db.prepare(sql).run(project.id, member.id, id)
  return { id, requirement: id }
}
function apply(ctx: Context, runs: Runs, c: Command): Applied {
  const { store, project, member } = ctx,
    p = project.id
  switch (c.type) {
    case 'requirement.dependencyAdd':
    case 'requirement.dependencyRemove':
      return changeDependency(ctx, c)
    case 'requirement.withdraw':
    case 'requirement.restore':
      return changeWithdrawal(ctx, c)
    case 'requirement.handover':
      return handoverWork(ctx, c)
    case 'import.tickets':
      return commitTickets(ctx, c)
    case 'intake.add':
    case 'intake.link':
    case 'intake.dismiss':
    case 'intake.dismissReply':
    case 'intake.restore':
    case 'intake.discardDraft':
    case 'requirement.create':
      return triage(ctx, c)
    case 'iteration.create':
    case 'iteration.update':
    case 'iteration.capacity':
    case 'iteration.add':
    case 'iteration.move':
    case 'iteration.close':
      return iterationCommand(ctx, c)
    case 'run.sequence':
    case 'run.queue':
    case 'run.cancel':
      return runs.command(ctx, c)
    case 'release.supplement':
    case 'release.rework':
    case 'release.plan':
    case 'release.decide':
    case 'release.dispatch':
    case 'release.receipt':
    case 'release.rollback':
    case 'release.promote':
    case 'release.close':
      return releaseCommand(ctx, c)
    case 'monitor.pause':
    case 'monitor.resume':
      return controlMonitor(ctx, c)
    case 'incident.report':
    case 'incident.review':
    case 'incident.action':
    case 'incident.log':
    case 'incident.handover':
    case 'incident.acknowledge':
    case 'incident.resolve':
    case 'incident.link':
    case 'incident.followUp':
      return incidentCommand(ctx, c)
    case 'notification.read':
    case 'notification.readAll':
      return acknowledge(ctx, c)
    case 'favorite.set':
      return setFavorite(ctx, c.id, c.active)
    case 'comment.add': {
      authorize(member, 'developer', 'product', 'reviewer', 'operator')
      requireNotWithdrawn(store.get(p, 'requirement', c.id))
      const comment = store.insert(p, 'comment', {
        requirement: c.id,
        actor: actor(member),
        text: c.text,
      })
      store.event(p, member, { type: c.type, subject: comment.id, requirement: c.id, note: c.text })
      return { id: comment.id, requirement: c.id }
    }
    default:
      return work(ctx, c)
  }
}
export function executeCommand(ctx: Context, runs: Runs, key: string, raw: unknown): Applied {
  const { store, project, member } = ctx
  const input = command.parse(raw)
  const hash = digest(JSON.stringify(input))
  return store.atomic(() => {
    const args = [project.id, member.id, key]
    const prior = store.db
      .prepare('SELECT digest,result FROM requests WHERE project=? AND actor=? AND request=?')
      .get(...args)
    if (prior) {
      if (input.type === 'run.queue' && input.incident) authorize(member, 'operator')
      if (input.type === 'incident.action') authorizeAction(ctx, input)
      if (
        input.type === 'incident.review' ||
        input.type === 'incident.log' ||
        input.type === 'incident.handover' ||
        input.type === 'incident.followUp'
      )
        authorize(member, 'operator')
      if (
        input.type === 'import.tickets' ||
        input.type.startsWith('iteration.') ||
        input.type === 'requirement.handover' ||
        input.type === 'intake.dismissReply' ||
        (input.type === 'requirement.answer' && input.reply) ||
        (input.type === 'requirement.create' && input.follows?.reply) ||
        input.type === 'requirement.dependencyAdd' ||
        input.type === 'requirement.dependencyRemove' ||
        input.type === 'requirement.withdraw' ||
        input.type === 'requirement.restore'
      )
        authorize(member, 'product')
      if (prior.digest !== hash) conflict('请求编号已用于不同的操作')
      return JSON.parse(String(prior.result)) as Applied
    }
    const result = apply(ctx, runs, input)
    store.db
      .prepare('INSERT INTO requests VALUES(?,?,?,?,?,?)')
      .run(...args, hash, JSON.stringify(result), store.now())
    return result
  })
}
