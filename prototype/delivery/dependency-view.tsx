import { ArrowDownRight, ArrowUpLeft, ChevronRight, Plus, CircleAlert } from 'lucide-react'
import type { Actor, Stage } from '../../packages/contracts/model.ts'
import { stagesText, when } from '../../apps/web/src/labels.ts'
import './dependency.css'

export type Ref = { id: string; version: number }
export type Peer = Ref & { title: string; ownerName: string; stage: Stage; status?: 'withdrawn' }
export type Link = Ref & {
  peer: Peer
  actor: Actor
  createdAt: string
  reason: string
  downstreamVersion: number
  upstreamVersion: number
}
export type Past = Link & {
  direction: 'waiting' | 'blocking'
  removed?: {
    actor: Actor
    at: string
    reason: string
    downstreamVersion: number
    upstreamVersion: number
  }
}
export type Group = { revision: number; waiting: Link[]; blocking: Link[]; history: number }
export type Page<T> = { offset: number; total: number; items: T[] }
export type Counts = { waiting: number; blocking: number }
export type Submission = Ref & { revision: number; upstream: Ref; reason: string } & (
    { type: 'requirement.dependencyAdd' } | { type: 'requirement.dependencyRemove'; relation: Ref }
  )
export const dependencyPageSize = 12
export const maxDependencyLinks = 16
export const dependencyReasonLimit = 240
export const dependencyFilter = { dependencies: '依赖' }
export type Section = 'waiting' | 'blocking' | 'history' | 'search'
export type Anchor = Ref & { title: string }
type Visit = { visit: (id: string) => void }

export function DependencyCounts({ waiting, blocking }: Counts) {
  if (!waiting && !blocking) return null
  return (
    <span className="dp-counts">
      {!!waiting && (
        <span>
          <ArrowUpLeft size={13} aria-hidden />
          等待前置 {waiting}
        </span>
      )}
      {!!blocking && (
        <span>
          <ArrowDownRight size={13} aria-hidden />
          阻塞下游 {blocking}
        </span>
      )}
    </span>
  )
}
export function DependencyRisk({ waiting }: { waiting: string[] }) {
  return (
    <span title={waiting.join('、')}>
      等待前置 · {waiting[0]}
      {waiting.length > 1 ? ' 等 ' + waiting.length + ' 项' : ''}
    </span>
  )
}
export function StatusHint({ waiting, show }: { waiting: number; show: () => void }) {
  if (!waiting) return null
  return (
    <section className="dp-warning" aria-label="前置交付检查">
      <CircleAlert size={16} aria-hidden />
      <span>等待 {waiting} 条前置需求交付后，才能提交发布计划。</span>
      <button className="link" type="button" onClick={show}>
        查看前置
        <ChevronRight size={14} aria-hidden />
      </button>
    </section>
  )
}
export function DownstreamHint({ count }: { count: number }) {
  return count ? <p>撤回后，{count} 条下游需求仍会等待本需求交付。</p> : null
}
function PeerTitle({ peer }: { peer: Peer }) {
  return (
    <span className="dp-peer">
      <span className="dp-ident">
        <code>{peer.id}</code>
        <span className={peer.status === 'withdrawn' ? 'dp-alert' : ''}>
          {peer.status === 'withdrawn' ? '已撤回' : stagesText[peer.stage]}
        </span>
        <span>{peer.ownerName}</span>
      </span>
      <strong>{peer.title}</strong>
    </span>
  )
}
export function Choice({ peer, pick }: { peer: Peer; pick: () => void }) {
  return (
    <button className="dp-item dp-choice" type="button" onClick={pick}>
      <PeerTitle peer={peer} />
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}
function OpenPeer({ peer, visit }: Visit & { peer: Peer }) {
  return (
    <button className="dp-item" type="button" onClick={() => visit(peer.id)}>
      <PeerTitle peer={peer} />
      <ChevronRight size={16} aria-hidden />
    </button>
  )
}
export function DependencyPanel({
  data,
  edit,
  show,
  visit,
}: Visit & { data: Group; edit: boolean; show: (section: Section) => void }) {
  const { waiting, blocking, history } = data
  const first = waiting.length ? 'waiting' : blocking.length ? 'blocking' : 'history'
  const related = !!waiting.length || !!blocking.length || !!history
  if (!related && !edit) return null
  return (
    <section className="dp-panel" aria-label="交付依赖">
      <div className="dp-head">
        <h3>交付依赖</h3>
        {related && (
          <button className="link" type="button" onClick={() => show(first)}>
            查看依赖
          </button>
        )}
        {edit && waiting.length < maxDependencyLinks && (
          <button className="link" type="button" onClick={() => show('search')}>
            <Plus size={15} aria-hidden />
            添加前置
          </button>
        )}
      </div>
      {waiting.length > 0 && (
        <div className="dp-side">
          <span className="dp-direction">
            <ArrowUpLeft size={15} aria-hidden />
            等待前置 {waiting.length}
          </span>
          <OpenPeer peer={waiting[0]!.peer} visit={visit} />
        </div>
      )}
      {blocking.length > 0 && (
        <div className="dp-side">
          <span className="dp-direction">
            <ArrowDownRight size={15} aria-hidden />
            阻塞下游 {blocking.length}
          </span>
          <OpenPeer peer={blocking[0]!.peer} visit={visit} />
        </div>
      )}
      {!waiting.length && !blocking.length && (
        <p>
          {history
            ? '暂无生效中的依赖，保留 ' + history + ' 条历史记录。'
            : '前置需求须在提交发布计划前交付。'}
        </p>
      )}
      {edit && waiting.length >= maxDependencyLinks && (
        <p>已达 {maxDependencyLinks} 条前置，待交付或解除后再添加。</p>
      )}
    </section>
  )
}
export function DependencyRow({
  direction,
  entry,
  remove,
  visit,
  past,
}: Visit & {
  direction: 'waiting' | 'blocking'
  entry: Link | Past
  remove?: () => void
  past?: boolean
}) {
  const { peer, reason, actor, createdAt } = entry
  const removed = 'removed' in entry ? entry.removed : undefined
  return (
    <section className="dp-row">
      {past && (
        <div className="dp-line">
          <strong>{removed ? '已解除' : '已满足'}</strong>
          <span>{direction === 'waiting' ? '前置需求' : '下游需求'}</span>
        </div>
      )}
      <OpenPeer peer={peer} visit={visit} />
      {!past && peer.status === 'withdrawn' && (
        <p className="dp-alert">
          {direction === 'waiting'
            ? '前置已撤回，仍需等待交付或解除依赖。'
            : '下游已撤回，恢复后仍需等待本需求交付。'}
        </p>
      )}
      <p>{reason}</p>
      <div className="dp-line">
        <span>
          {actor.name} 添加 · <time title={createdAt}>{when(createdAt)}</time>
        </span>
        {remove && (
          <button
            type="button"
            aria-label={'解除前置 ' + peer.id}
            className="link"
            onClick={remove}
          >
            解除依赖
          </button>
        )}
      </div>
      {removed && (
        <>
          <p>{removed.reason}</p>
          <div className="dp-line">
            <span>
              {removed.actor.name} 解除 · <time title={removed.at}>{when(removed.at)}</time>
            </span>
          </div>
        </>
      )}
    </section>
  )
}
