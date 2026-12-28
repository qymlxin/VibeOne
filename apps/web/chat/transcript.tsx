import { personalApp } from './personal.ts'
import { lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Feature } from './feature.tsx'
import { TurnIndex } from './turn-index.tsx'
import { Activity, RunningLabel } from './activity.tsx'
import { Handoff, quote, RestoreDraft } from './handoff.tsx'
import {
  MessageSquarePlus,
  ArrowRightLeft,
  ArrowDown,
  Copy,
  MessageSquareQuote,
  Scissors,
  Square,
} from 'lucide-react'
import {
  active,
  statuses,
  engineName,
  mergePage,
  type Agent,
  type Host,
  type Session,
  type Turn,
} from './host.ts'
import { hasHidden } from './visible-text.ts'
import { effortLabels } from './dispatch.tsx'
import { ImageHistory } from './pictures.tsx'
import { Avatar } from './avatar.tsx'
import { date, type Apply } from './ui.tsx'
import type { Drafts } from './composer.tsx'
import { useTrajectoryDisplayMode } from './appearance.ts'

export function useHistory(host: Host, project: string, session?: Session) {
  const id = session?.id
  const latest = useQuery({
    queryKey: ['history', project, id],
    enabled: !!id,
    queryFn: ({ signal }) => host.history(project, id!, undefined, signal),
    refetchInterval: session?.active ? 1500 : false,
  })
  // Keep polling lightweight. Fetch a transcript page only when the project index changes.
  const stamp =
    session &&
    [id, session.turnCount, session.updatedAt, session.paused, session.queued, session.active].join(
      '/',
    )
  const previous = useRef(stamp)
  const refresh = latest.refetch
  useEffect(() => {
    if (previous.current !== stamp && id) void refresh({ cancelRefetch: false })
    previous.current = stamp
  }, [stamp, id, refresh])
  const [older, save] = useState<{
    id: string
    turns: Turn[]
    more: boolean
    loading?: boolean
    failed?: boolean
  }>()
  const prefix = older?.id === id ? older : undefined
  const recent = latest.data?.turns ?? []
  const turns = mergePage(prefix?.turns ?? [], recent)
  const canLoad = turns.length > recent.length ? prefix?.more : latest.data?.hasMore
  // Retain the overlapping tail when an incoming turn shifts a page boundary.
  useLayoutEffect(() => {
    if (
      prefix &&
      !prefix.loading &&
      turns.length > recent.length &&
      recent.at(-1)?.seq !== prefix.turns.at(-1)?.seq
    )
      save({ ...prefix, turns })
  }, [prefix, turns, recent])
  const generation = useRef(0)
  useLayoutEffect(() => {
    save(undefined)
    return () => {
      generation.current++
    }
  }, [project, id])
  async function load() {
    const first = turns[0]
    if (!first || !id || prefix?.loading) return
    const version = ++generation.current
    const prior = { id, turns, more: true }
    save({ ...prior, loading: true })
    try {
      const page = await host.history(project, id, first.seq)
      if (generation.current === version)
        save({ id, turns: [...page.turns, ...prior.turns], more: page.hasMore })
    } catch {
      if (generation.current === version) save({ ...prior, failed: true })
    }
  }
  return {
    turns,
    canLoad,
    load,
    loading: prefix?.loading,
    failed: prefix?.failed,
    pending: latest.isPending,
    error: latest.isError,
    refresh,
  }
}
const issues: Record<string, string> = {
  context_error: '无法恢复原上下文。检查执行节点后再继续，或明确重置。',
  sdk_error: '执行节点调用失败，请检查节点配置。',
  limit: '已达到执行或输出上限。',
  offline: '节点离线。',
}
function issueText(code: string, agent?: Agent) {
  if (personalApp) {
    if (code === 'sdk_error') {
      if (agent?.engine === 'claude')
        return 'Claude 调用失败。请在「本机智能体」中核对本次 API Key，并检查网络和额度。'
      if (agent?.engine === 'codex')
        return 'Codex 调用失败。请在官方 Codex 中确认已登录，检查网络与额度后再手动重试。'
    }
    if (code === 'context_error')
      return '无法恢复原上下文。请确认工作目录和智能体未变，或新建对话。'
    if (code === 'offline') return '本机智能体已离线，请检查本次启用的项目和工作目录。'
  }
  return issues[code]
}
const Answer = lazy(() => import('./answer.tsx'))
export function goTo(seq: number) {
  const element = document.getElementById('turn-' + seq)
  element?.scrollIntoView({ block: 'start' })
  element?.focus({ preventScroll: true })
}
export function Transcript({
  host,
  pid,
  history,
  agents,
  apply,
  busy,
  drafts,
  notify,
  share,
  fork,
  follow,
}: {
  host: Host
  pid: string
  history: ReturnType<typeof useHistory>
  agents: Agent[]
  apply?: Apply
  busy: boolean
  drafts: Drafts
  notify: (s: string) => void
  share?: (text: string) => void
  fork?: (text: string, seq: number, answer: boolean) => void
  follow: { current: boolean }
}) {
  const { turns } = history
  const viewport = useRef<HTMLDivElement>(null),
    [bottom, setBottom] = useState(true)
  const prev = useRef<{ seq: number; offset: number } | undefined>(undefined)
  const [trajectory] = useTrajectoryDisplayMode()
  function jump() {
    const list = viewport.current
    if (list) list.scrollTop = list.scrollHeight
    follow.current = true
    setBottom(true)
  }
  const last = turns.at(-1)
  useLayoutEffect(() => {
    const anchor = prev.current,
      list = viewport.current
    if (!list) return
    if (anchor && !history.loading) {
      const el = document.getElementById('turn-' + anchor.seq)
      if (el) list.scrollTop += el.getBoundingClientRect().top - anchor.offset
      prev.current = undefined
    } else if (follow.current) jump()
  }, [last, history.loading, follow])
  useLayoutEffect(() => {
    const list = viewport.current
    if (!list?.firstElementChild) return
    const observer = new ResizeObserver(() => {
      if (follow.current) jump()
    })
    observer.observe(list.firstElementChild)
    return () => observer.disconnect()
  }, [follow])
  async function copy(text: string) {
    if (hasHidden(text)) return notify('含隐藏控制字符，请核对后手动选择文本。')
    try {
      await navigator.clipboard.writeText(text)
      notify('已复制')
    } catch {
      notify('无法复制，请手动选择文本。')
    }
  }
  const [restore, recover] = useState<Turn>()
  const [handoff, route] = useState<{ from: Agent; answer: string }>()
  function actions(text: string, seq: number, answer: boolean, from?: Agent) {
    return (
      <div className="row wrap tools">
        <button onClick={() => void copy(text)}>
          <Copy />
          复制
        </button>
        {apply && (
          <button
            onClick={() => {
              try {
                drafts.insert?.(quote(text))
              } catch (e) {
                notify((e as Error).message)
              }
            }}
          >
            <MessageSquareQuote />
            引用
          </button>
        )}
        {fork && text.trim() && (
          <button disabled={busy} onClick={() => fork(quote(text), seq, answer)}>
            <MessageSquarePlus />
            引用新建
          </button>
        )}
        {apply && from && agents.length > 1 && (
          <button onClick={() => route({ from, answer: text })}>
            <ArrowRightLeft />
            转交成员
          </button>
        )}
        {share && (
          <button onClick={() => share(text)}>
            <Scissors />
            处理选段
          </button>
        )}
      </div>
    )
  }
  return (
    <div className="transcript">
      {restore && apply && (
        <RestoreDraft
          turn={restore}
          member={agents.find((a) => a.id === restore.agentId)}
          drafts={drafts}
          done={(member) => {
            recover(undefined)
            if (member) notify('已追加到草稿，接收人为' + member.name)
          }}
        />
      )}
      {handoff && (
        <Handoff
          {...handoff}
          recipients={agents.filter((a) => a.id !== handoff.from.id)}
          drafts={drafts}
          done={(target) => {
            route(undefined)
            if (target) notify('已转为给' + target.name + '的草稿')
          }}
        />
      )}
      <div
        ref={viewport}
        className="scroll"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 55
          setBottom(follow.current)
        }}
      >
        <div className="read thread">
          {history.canLoad && (
            <button
              disabled={history.loading}
              className="load"
              onClick={() => {
                const el = document.getElementById('turn-' + turns[0]!.seq)
                if (el)
                  prev.current = { seq: turns[0]!.seq, offset: el.getBoundingClientRect().top }
                follow.current = false
                void history.load()
              }}
            >
              {history.loading ? '加载中…' : history.failed ? '加载失败，重试' : '加载更早记录'}
            </button>
          )}
          {turns.map((t) => {
            const a = agents.find((agent) => agent.id === t.agentId)
            return (
              <article data-seq={t.seq} tabIndex={-1} id={'turn-' + t.seq} key={t.id}>
                <div className="question">
                  <small>
                    {t.author} · {date(t.createdAt)}
                    {t.dispatch &&
                      t.dispatch.total > 1 &&
                      ' · 指派 ' + t.dispatch.index + '/' + t.dispatch.total}
                    {t.dispatch?.effort && ' · 强度 ' + effortLabels[t.dispatch.effort]}
                  </small>
                  <div className="bubble">{t.text}</div>
                  {!!t.dispatch?.images && (
                    <ImageHistory host={host} pid={pid} id={t.id} count={t.dispatch.images} />
                  )}
                  {actions(t.text, t.seq, false)}
                </div>
                <div className="row wrap byline">
                  {a && <Avatar agent={a} animated={t.status === 'running'} />}
                  <strong className="cut">{a?.name ?? '成员'}</strong>
                  <small>
                    {a && engineName[a.engine]} · {date(t.updatedAt, true)}
                  </small>
                  {t.status === 'running' ? (
                    <RunningLabel />
                  ) : (
                    t.status !== 'succeeded' && (
                      <small className={active(t) ? 'highlight' : 'danger'}>
                        {statuses[t.status]}
                      </small>
                    )
                  )}
                  {apply &&
                    ['succeeded', 'failed', 'interrupted', 'cancelled'].includes(t.status) && (
                      <button className="chip" disabled={busy} onClick={() => recover(t)}>
                        {t.status === 'succeeded' ? '复用提问' : '恢复到草稿'}
                      </button>
                    )}
                  {apply && active(t) && t.status !== 'cancelling' && (
                    <button
                      disabled={busy}
                      className="stop"
                      onClick={() => void apply({ type: 'turn.cancel', id: t.id })}
                    >
                      <Square />
                      {t.status === 'queued' ? '取消排队' : '停止并暂停'}
                    </button>
                  )}
                </div>
                <Activity turn={t} expanded={trajectory === 'expanded'} />
                {t.answer && (
                  <Feature
                    loading={<p className="plain-reply">{t.answer}</p>}
                    unavailable={
                      <>
                        <small>排版暂时不可用，以下为纯文本。</small>
                        <p className="plain-reply">{t.answer}</p>
                      </>
                    }
                  >
                    <Answer text={t.answer} />
                  </Feature>
                )}
                {t.error && issues[t.error] && <p className="danger">{issueText(t.error, a)}</p>}
                {t.usage && (
                  <small>
                    输入 {t.usage.input} · 输出 {t.usage.output} tokens
                  </small>
                )}
                {t.answer &&
                  actions(t.answer, t.seq, true, t.status === 'succeeded' ? a : undefined)}
              </article>
            )
          })}
        </div>
      </div>
      {turns.length >= 2 && (
        <TurnIndex
          {...{ turns, viewport }}
          jump={(seq) => {
            follow.current = false
            goTo(seq)
          }}
        />
      )}
      {!bottom && (
        <button className="jump icon" aria-label="返回最新消息" onClick={jump}>
          <ArrowDown />
        </button>
      )}
    </div>
  )
}
