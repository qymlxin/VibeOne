import { BookOpen, ClipboardList, Clock3, History, Plus, UserRoundCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { allowed, coordinator, type Member } from '../../packages/contracts/model.ts'
import {
  historyLimit,
  reviewLimit,
  updateLimit,
  actionLimit,
  incidentSummary,
  type IncidentSnapshot,
  type Action,
  type Review,
  type Change,
} from '../../packages/contracts/incident-review.ts'
import './incident-view.css'

export const caseFilters = {
  active: '未解决',
  mine: '我负责',
  awaitingReview: '待复盘',
  corrective: '待整改',
  resolved: '已解决',
  all: '全部',
}
export const actionNames = {
  report: '提交进度',
  assign: '调整分工',
  verify: '验证通过',
  waive: '不再处理',
  reopen: '重新打开',
}
export const logNames = {
  impact: '影响',
  mitigation: '处置',
  verification: '验证',
  handover: '交接',
}
export const caseTitles = {
  log: '记录进展',
  handover: '交接事件',
  review: '发布复盘',
  correct: '修订复盘',
  follow: '转为跟进收件',
  ...actionNames,
}
export type Intent =
  | { kind: Exclude<keyof typeof caseTitles, keyof typeof actionNames> }
  | { kind: keyof typeof actionNames; action: Action }
type Item = IncidentSnapshot['incident']
type Edit = (intent: Intent) => void
const stamp = (at: string) =>
  new Date(at).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
function duration(s?: number) {
  if (s === undefined) return '—'
  if (s < 60) return s + ' 秒'
  if (s < 3600) return Math.floor(s / 60) + ' 分 ' + (s % 60) + ' 秒'
  return Math.floor(s / 3600) + ' 小时 ' + Math.floor((s % 3600) / 60) + ' 分'
}
function Due({ date }: { date: string }) {
  const overdue = date < new Date().toISOString().slice(0, 10)
  return (
    <time dateTime={date} className={overdue ? 'bad' : undefined}>
      {overdue ? '已逾期 · ' : ''}
      {date} UTC
    </time>
  )
}
export function IncidentEntry({ i, open }: { i: Item; open: () => void }) {
  const stats = i.review
  return (
    <>
      <button className="outline small" onClick={open}>
        <BookOpen size={14} />
        处置与复盘
      </button>
      {i.status !== 'resolved' && i.coordinator && <small>当前接手 · {i.coordinator.name}</small>}
      {!!i.logCount && <small>{i.logCount} 条记录</small>}
      {i.status === 'resolved' &&
        (!stats ? (
          <span className="badge">待复盘</span>
        ) : (
          <>
            <small>复盘 v{stats.revision}</small>
            {stats.pending ? (
              <>
                <span className="badge warn">{stats.pending} 项待整改</span>
                {stats.due && (
                  <small>
                    最早到期 · <Due date={stats.due} />
                  </small>
                )}
              </>
            ) : (
              <span className="badge good">{stats.actions ? '整改已结' : '无需整改'}</span>
            )}
          </>
        ))}
    </>
  )
}
function ReviewBlock({ review: r }: { review: Review }) {
  return (
    <div className="case-review">
      <p className="muted">
        v{r.revision} · {r.actor.name} · {stamp(r.at)}
      </p>
      {r.reason && (
        <p>
          <b>修订理由</b>
          {r.reason}
        </p>
      )}
      <p>
        <b>实际影响</b>
        {r.impact}
      </p>
      <p>
        <b>{r.causeStatus === 'investigating' ? '原因待查' : '已确认原因'}</b>
        {r.cause}
      </p>
      <p>
        <b>恢复依据</b>
        {r.recovery}
      </p>
      {r.noAction && (
        <p>
          <b>无需整改</b>
          {r.noAction}
        </p>
      )}
      {!!r.added.length && (
        <p>
          <b>新增整改</b>
          {r.added.join('、')}
        </p>
      )}
    </div>
  )
}
function ChangeRow({ event: e }: { event: Change }) {
  return (
    <li>
      <div className="muted">
        {stamp(e.at)} · {e.actor.name} · {actionNames[e.kind]}
      </div>
      {e.kind === 'assign' && (
        <p>
          交给 {e.owner.name} · {e.due} UTC
        </p>
      )}
      <p>{e.note}</p>
    </li>
  )
}
function ActionCard({
  action: a,
  operator,
  staff,
  me,
  edit,
  lastPending,
}: {
  action: Action
  operator: boolean
  staff: Member[]
  me: Member
  edit: Edit
  lastPending: boolean
}) {
  const open = a.status === 'open'
  const active = staff.some((m) => m.id === a.owner.id && coordinator(m))
  const room = a.history.length < historyLimit - 1
  const latest = a.history.at(-1)
  return (
    <section className="case-action" aria-label={'整改 ' + a.id}>
      <div className="clusters">
        <span className={'badge ' + (open ? 'warn' : a.status === 'verified' ? 'good' : '')}>
          {open ? '待整改' : a.status === 'verified' ? '已验证' : '已停止'}
        </span>
        <strong>
          {a.id} · {a.title}
        </strong>
      </div>
      <p className="muted">
        {a.owner.name}
        {open && !active ? '（已不可用）' : ''} · {open ? <Due date={a.due} /> : a.due + ' UTC'}
      </p>
      {latest && (
        <p>
          {actionNames[latest.kind]} · {latest.note}
        </p>
      )}
      <details>
        <summary>分工与处置记录（{a.history.length}）</summary>
        <p>
          初始分工 · {a.initial.owner.name} · {a.initial.due} UTC
        </p>
        <ol>
          {a.history.map((e, index) => (
            <ChangeRow key={index} event={e} />
          ))}
        </ol>
      </details>
      {open && lastPending && (
        <p className="muted">
          原因仍待查。请先修订复盘确认原因，或新增排查任务，再结束最后一项整改。
        </p>
      )}
      {!room && (
        <p className="muted">
          {open ? '仅剩一次结项记录，需由运维处理。' : '已达到记录上限，无法重新打开。'}
        </p>
      )}
      <div className="clusters">
        {open && room && active && a.owner.id === me.id && coordinator(me) && (
          <button className="outline small" onClick={() => edit({ kind: 'report', action: a })}>
            提交进度
          </button>
        )}
        {operator && open && room && (
          <button className="outline small" onClick={() => edit({ kind: 'assign', action: a })}>
            调整分工
          </button>
        )}
        {operator && open && !lastPending && (
          <>
            <button className="outline small" onClick={() => edit({ kind: 'verify', action: a })}>
              验证通过
            </button>
            <button className="link" onClick={() => edit({ kind: 'waive', action: a })}>
              不再处理
            </button>
          </>
        )}
        {operator && !open && room && (
          <button className="outline small" onClick={() => edit({ kind: 'reopen', action: a })}>
            重新打开
          </button>
        )}
      </div>
    </section>
  )
}
export function IncidentPanel({
  snapshot,
  me,
  staff,
  edit,
  ai,
}: {
  snapshot: IncidentSnapshot
  me: Member
  staff: Member[]
  edit: Edit
  ai?: ReactNode
}) {
  const { incident: i, updates, reviews, actions } = snapshot
  const current = reviews.at(-1),
    done = i.status === 'resolved'
  const operator = allowed(me, 'operator')
  const lead = i.coordinator ?? i.acknowledgedBy
  const next = staff.some((m) => allowed(m, 'operator') && m.id !== lead?.id)
  const pending = actions.filter((a) => a.status === 'open')
  const span = incidentSummary(i)
  return (
    <div className="case-view">
      <h3>{i.title}</h3>
      <div className="case-stats">
        <div>
          首次认领<strong>{duration(span.acknowledgedAfterSeconds)}</strong>
        </div>
        <div>
          解决用时<strong>{duration(span.resolvedAfterSeconds)}</strong>
        </div>
        <div>
          {done ? '最终接手' : '当前接手'}
          <strong>{lead?.name ?? '未认领'}</strong>
        </div>
      </div>
      {operator && !done && updates.length < updateLimit && (
        <div className="clusters">
          <button className="primary small" onClick={() => edit({ kind: 'log' })}>
            <Plus size={14} />
            记录进展
          </button>
          {lead && next && (
            <button className="outline small" onClick={() => edit({ kind: 'handover' })}>
              <UserRoundCheck size={14} />
              交接事件
            </button>
          )}
          {lead && !next && <span className="muted">暂无其他在岗运维</span>}
        </div>
      )}
      {!operator && <p className="muted">处置和复盘由运维负责。整改负责人可以提交进度。</p>}
      {!done && updates.length >= updateLimit && (
        <p className="muted">已达 {updateLimit} 条上限。仍可按原流程确认恢复。</p>
      )}
      <details open={!done} className="case-ledger">
        <summary>
          <History size={15} />
          处置时间线 · {updates.length} 条记录
        </summary>
        <ol>
          <li>
            <span className="muted">{stamp(i.createdAt)} · 事件开始</span>
          </li>
          {[
            ...(i.acknowledgedAt
              ? [{ at: i.acknowledgedAt, text: (i.acknowledgedBy?.name ?? '') + ' 认领', note: '' }]
              : []),
            ...updates.map((u) => ({
              at: u.at,
              text:
                u.actor.name +
                ' · ' +
                logNames[u.kind] +
                (u.kind === 'handover' ? '给 ' + u.to.name : ''),
              note: u.note,
            })),
          ]
            .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
            .map((u, n) => (
              <li key={n}>
                <span className="muted">
                  {stamp(u.at)} · {u.text}
                </span>
                {u.note && <p>{u.note}</p>}
              </li>
            ))}
          {i.resolvedAt && (
            <li>
              <span className="muted">
                {stamp(i.resolvedAt)} · {i.resolvedBy?.name} 解决
              </span>
              <p>{i.resolution}</p>
            </li>
          )}
        </ol>
      </details>
      {done ? (
        <>
          <div className="clusters">
            <h3>事件复盘</h3>
            <span className="grow" />
            {operator && reviews.length < reviewLimit && (
              <button
                className={current ? 'outline small' : 'primary small'}
                onClick={() => edit({ kind: current ? 'correct' : 'review' })}
              >
                {current ? '修订复盘' : '发布复盘'}
              </button>
            )}
          </div>
          {!current ? (
            <p className="muted">尚未复盘。写清影响、原因与恢复依据，明确整改负责人和截止日。</p>
          ) : (
            <>
              <ReviewBlock review={current} />
              {reviews.length > 1 && (
                <details>
                  <summary>查看历次版本（{reviews.length - 1}）</summary>
                  {reviews
                    .slice(0, -1)
                    .reverse()
                    .map((r) => (
                      <ReviewBlock key={r.revision} review={r} />
                    ))}
                </details>
              )}
              {reviews.length >= reviewLimit && <p className="muted">复盘版本已达上限。</p>}
              {!!actions.length && (
                <>
                  <div className="clusters">
                    <h3>整改事项</h3>
                    <span className="badge">
                      {pending.length} / {actions.length} 待处理
                    </span>
                    <span className="grow" />
                    {operator && !i.intake && pending.length > 0 && (
                      <button className="outline small" onClick={() => edit({ kind: 'follow' })}>
                        <ClipboardList size={14} />
                        转为跟进收件
                      </button>
                    )}
                  </div>
                  {i.intake && <p className="muted">已有跟进收件，后续调整不会同步到收件箱。</p>}
                  {actions.map((a) => (
                    <ActionCard
                      key={a.id}
                      action={a}
                      operator={operator}
                      staff={staff}
                      me={me}
                      edit={edit}
                      lastPending={current.causeStatus === 'investigating' && pending.length === 1}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </>
      ) : (
        <p className="muted">
          <Clock3 size={15} /> 解决后可以发布复盘。记录进展与交接不会解除交付阻塞。
        </p>
      )}
      {operator && ai}
    </div>
  )
}
