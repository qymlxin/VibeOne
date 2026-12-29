export type Engine = 'codex' | 'claude'
export type Project = { id: string; name: string; role: 'viewer' | 'admin' | 'member' }
export type Profile = {
  host: 'local' | 'server'
  personalProjects?: true
  user: { id: string; name: string }
  projects: Project[]
}
export type Agent = { id: string; name: string; role: string; engine: Engine; fixed: boolean }
export type ActivityFilter = 'active' | 'waiting' | 'recent'
export type Overview = {
  counts: Record<ActivityFilter, number>
  items: Array<
    Pick<Session, 'id' | 'title' | 'updatedAt' | 'active' | 'paused' | 'queued'> & {
      project: string
    }
  >
}
export type Session = {
  id: string
  title: string
  agentIds: string[]
  pinned: boolean
  archived: boolean
  paused: boolean
  updatedAt: number
  turnCount: number
  queued: number
  active: boolean
}
export type OptionalInput = 'effort' | 'jpeg'
export type Space = {
  agents: Agent[]
  sessions: Session[]
  engines: Engine[]
  inputs?: OptionalInput[]
}
export type Effort = 'low' | 'medium' | 'high'
export type Turn = {
  dispatch?: { id: string; index: number; total: number; images: number; effort?: Effort }
  id: string
  seq: number
  text: string
  author: string
  agentId: string
  status: 'queued' | 'running' | 'cancelling' | 'cancelled' | 'failed' | 'interrupted' | 'succeeded'
  answer: string
  steps: { kind: 'tool' | 'plan' | 'notice'; text: string }[]
  createdAt: number
  updatedAt: number
  error?: string
  usage?: { input: number; output: number }
}
export const statuses = {
  queued: '排队中',
  running: '执行中',
  cancelling: '正在停止',
  cancelled: '已取消',
  failed: '执行失败',
  interrupted: '执行中断',
  succeeded: '已完成',
}
export type LookupHit = {
  sessionId: string
  title: string
  seq: number
  updatedAt: number
  source: 'text' | 'answer'
  snippet: string
}
export type LookupResult = { items: LookupHit[]; before?: string; scanned: number }
export type History = { session: Session; turns: Turn[]; hasMore: boolean }
export type ResponseValue = { choices: number[] } | { text: string }
export type TeamMember = Pick<Agent, 'name' | 'role' | 'engine'>
export type Command =
  | { type: 'record.save'; collection: string; id: string; previous: string; value: string }
  | { type: 'team.create'; title: string; members: TeamMember[] }
  | {
      type: 'turn.respond'
      id: string
      requestId: string
      allow: boolean
      answers?: ResponseValue[]
    }
  | { type: 'agent.create'; name: string; role: string; engine: Engine }
  | { type: 'agent.edit'; id: string; name: string; role: string }
  | { type: 'agent.remove' | 'turn.cancel' | 'session.reset'; id: string }
  | { type: 'session.create'; title: string; agentIds: string[] }
  | { type: 'session.members'; id: string; previous: string[]; agentIds: string[] }
  | { type: 'session.delete'; id: string; title: string; updatedAt: number; turnCount: number }
  | { type: 'session.clear'; id: string; turnCount: number }
  | { type: 'session.rename'; id: string; title: string }
  | { type: 'session.pin' | 'session.archive' | 'session.pause'; id: string; value: boolean }
  | { type: 'session.order'; id: string; previous: string[]; turnIds: string[] }
  | { type: 'turn.revise'; id: string; previous: string; text: string }
  | {
      type: 'turn.dispatch'
      id: string
      text: string
      agentIds: string[]
      effort?: Effort
      images?: string[]
    }
  | { type: 'turn.send'; id: string; text: string; agentId: string }

export const engineName = { codex: 'Codex', claude: 'Claude Code' }
export const bytes = (s: string) => new TextEncoder().encode(s).byteLength
const responseMessages: Record<number, string> = {
  400: '请检查输入内容、名称长度和成员选择。',
  401: '密钥无效或已失效，请重新连接。',
  403: '当前账号没有该权限。',
  404: '找不到项目或会话，请刷新。',
  409: '状态冲突，请检查重名、成员引用或排队中的消息。',
  413: '内容过长，请缩短后再试。',
  429: '队列已满，请稍后重试。',
}
export class HostError extends Error {
  readonly status: number
  constructor(status: number) {
    super(responseMessages[status] ?? 'Host 暂时不可用，请检查连接后重试。')
    this.status = status
  }
}
export class Host {
  readonly #key: string
  // Only an ambiguous result keeps a receipt key. Deliberately repeated successful sends get fresh keys.
  readonly #pending = new Map<string, string>()
  readonly #unauthorized: () => void
  constructor(key: string, unauthorized = () => {}) {
    this.#key = key
    this.#unauthorized = unauthorized
  }
  async #request<T>(path: string, signal?: AbortSignal, body?: string, key?: string): Promise<T> {
    const deadline = AbortSignal.timeout(15000)
    const response = await fetch('/v1/' + path, {
      mode: 'same-origin',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + this.#key,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body,
      signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    })
    if (response.status === 401) this.#unauthorized()
    if (!response.ok) throw new HostError(response.status)
    return (await response.json()) as T
  }
  me() {
    return this.#request<Profile>('me')
  }
  overview(filter: 'all' | ActivityFilter, page: number, signal?: AbortSignal) {
    return this.#request<Overview>('me/activity/' + filter + '/' + page, signal)
  }
  personalProjects<T>(action?: object, signal?: AbortSignal, key?: string) {
    return this.#request<T>(
      'personal/projects',
      signal,
      action ? JSON.stringify(action) : undefined,
      action ? (key ?? crypto.randomUUID()) : undefined,
    )
  }
  devices<T>(project: string, action?: object, signal?: AbortSignal) {
    return this.#request<T>(
      'projects/' + encodeURIComponent(project) + '/devices',
      signal,
      action ? JSON.stringify(action) : undefined,
      action ? crypto.randomUUID() : undefined,
    )
  }
  resource<T>(project: string, kind: string, id: string, signal?: AbortSignal) {
    if (![kind, id].every((value) => /^[a-zA-Z0-9_-]+(?:\.[0-9]+)?$/.test(value)))
      throw new Error('无效的资源标识')
    return this.#request<T>(
      'projects/' + encodeURIComponent(project) + '/resources/' + kind + '/' + id,
      signal,
    )
  }
  space(project: string, signal?: AbortSignal) {
    return this.#request<Space>('projects/' + encodeURIComponent(project) + '/space', signal)
  }
  lookup(project: string, query: string, before?: string, signal?: AbortSignal) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(project)) throw new Error('无效的项目标识')
    return this.#request<LookupResult>(
      'projects/' + encodeURIComponent(project) + '/lookup',
      signal,
      JSON.stringify({ query, ...(before ? { before } : {}) }),
    )
  }
  history(project: string, id: string, before?: number, signal?: AbortSignal) {
    return this.#request<History>(
      'projects/' +
        encodeURIComponent(project) +
        '/sessions/' +
        encodeURIComponent(id) +
        '?limit=40' +
        (before ? '&before=' + before : ''),
      signal,
    )
  }
  async command(project: string, command: Command) {
    const body = JSON.stringify(command),
      receipt =
        project +
        ':' +
        Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))),
        ).join('.')
    const key = this.#pending.get(receipt) ?? crypto.randomUUID()
    // Never hold answers, images or pasted text while waiting for a retry.
    this.#pending.set(receipt, key)
    try {
      const result = await this.#request<{ id: string }>(
        'projects/' + encodeURIComponent(project) + '/commands',
        undefined,
        body,
        key,
      )
      if (!result.id) throw Error()
      this.#pending.delete(receipt)
      return result.id
    } catch (e) {
      if (e instanceof HostError && e.status < 500) {
        this.#pending.delete(receipt)
        throw e
      }
      throw Error('未收到 Host 回执。请保持内容不变并重试，避免重复提交。')
    }
  }
}
export const active = (t: Turn) => ['running', 'queued', 'cancelling'].includes(t.status)
export const match = (s: string, q: string) =>
  s.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())
export function mergePage(older: Turn[], recent: Turn[]) {
  const first = recent[0]
  if (!first) return []
  const prefix = older.filter((t) => t.seq < first.seq)
  return prefix.at(-1)?.seq === first.seq - 1 ? [...prefix, ...recent] : recent
}
export type Trigger = { from: number; to: number; kind: '/' | '@'; query: string }
export function trigger(text: string, caret: number): Trigger | undefined {
  const left = /(?:^|\s)([@/])([^\s/@]*)$/u.exec(text.slice(0, caret))
  if (!left) return
  const next = text.slice(caret).search(/[\s/@]/u)
  return {
    kind: left[1] as Trigger['kind'],
    from: caret - 1 - left[2]!.length,
    to: next < 0 ? text.length : caret + next,
    query: left[2]!,
  }
}
