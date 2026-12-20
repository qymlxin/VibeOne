import type { Config, Project } from './config.ts'
import { Problem } from './errors.ts'
import type { GitlabCandidate } from './gitlab-note.ts'
import { verifyGitlabNote } from './gitlab-verify.ts'
import { receiveReply, replyTarget } from './reply-thread.ts'
import type { Store } from './store.ts'

type Receipt = ReturnType<typeof receiveReply>
type Scope = { starts: number[]; pending: Map<string, Promise<Receipt>>; waiting: number }
function busy() {
  return new Problem(429, 'gitlab_busy', 'GitLab 评论核对繁忙，请稍后重试。')
}

// One gate per server. Only configured projects with an existing, matching local source get a bucket.
export function gitlabReplies(
  config: Config,
  store: Store,
  http: typeof fetch = fetch,
  clock = () => performance.now(),
) {
  const scopes = new Map<string, Scope>()
  let active = 0
  return async function receive(project: Project, input: GitlabCandidate): Promise<Receipt> {
    const link = project.gitlab
    if (!link?.replies) return
    const target = replyTarget(store, project, input)
    if (!target) return
    const { id, duplicate } = target
    if (duplicate) return { id, duplicate }
    let scope = scopes.get(project.id)
    if (!scope) {
      scope = { starts: [], pending: new Map(), waiting: 0 }
      scopes.set(project.id, scope)
    }
    const current = scope.pending.get(id)
    if (current) {
      // Only acknowledge the earlier transaction. Never reuse its proof with another payload.
      if (scope.waiting >= 8) throw busy()
      scope.waiting++
      try {
        await current
        if (replyTarget(store, project, input)?.duplicate) return { id, duplicate: true }
        return
      } finally {
        scope.waiting--
      }
    }
    const now = clock()
    scope.starts = scope.starts.filter((t) => t > now - 60_000)
    if (scope.starts.length >= 60 || scope.pending.size >= 4 || active >= 16) throw busy()
    scope.starts.push(now)
    const policy = JSON.stringify(link)
    const operation = verifyGitlabNote(config, link, input, http).then((checked) => {
      if (!checked || JSON.stringify(project.gitlab) !== policy) return
      return store.atomic(() => receiveReply(store, project, checked))
    })
    scope.pending.set(id, operation)
    active++
    try {
      return await operation
    } finally {
      scope.pending.delete(id)
      active--
    }
  }
}
