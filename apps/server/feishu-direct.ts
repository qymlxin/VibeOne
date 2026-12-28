import { openQuestions } from '../../packages/contracts/clarifications.ts'
import type { Intake, Requirement } from '../../packages/contracts/model.ts'
import type { Context } from './context.ts'
import { questionGrant, questionRound } from './feishu-questions.ts'
import { chatReplyId, type IncomingReply } from './reply-thread.ts'
import { replyAddress } from './return-address.ts'

type Scope = Pick<Context, 'store' | 'project'>

// Check both at first delivery and when presenting a pending reply. Query the existing
// resource index before opening any requirement. A reused reference proves nothing.
export function directQuestion(
  scope: Scope,
  sourceId: string,
  resource: string,
  postedAt: string,
  loaded?: { source: Intake; item: Requirement },
) {
  const { store, project } = scope
  const [parent, other] = store.list(project.id, 'feedback', { resource, limit: 2 })
  if (
    !parent ||
    other ||
    parent.status !== 'accepted' ||
    parent.source !== sourceId ||
    !parent.question ||
    !parent.questionAt ||
    parent.questionAt > postedAt ||
    !parent.reference ||
    !project.feishu
  )
    return
  const source = loaded?.source ?? store.find(project.id, 'intake', sourceId)
  if (
    !source ||
    source.id !== sourceId ||
    source.requirement !== parent.requirement ||
    chatReplyId(project.id, project.feishu.appId, source.origin, parent.reference) !== resource
  )
    return
  const route = replyAddress(store, project, source)
  if (!route) return
  const item = loaded?.item ?? store.find(project.id, 'requirement', parent.requirement)
  if (!item || !questionGrant(scope, item, source, route)) return
  const { id, round, title } = parent.question
  const question = openQuestions(item.clarifications).find((q) => q.id === id)
  if (!question || questionRound(question) !== round) return
  return { questionId: id, title, message: parent.message }
}
export function directParent(scope: Scope, sourceId: string, input: IncomingReply) {
  if (input.provider !== 'feishu' || !input.parentId) return
  const resource = chatReplyId(scope.project.id, input.appId, input.room, input.parentId)
  if (directQuestion(scope, sourceId, resource, input.postedAt)) return resource
}
