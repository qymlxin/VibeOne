import { CornerDownRight, CornerLeftUp, ChevronRight, Plus } from 'lucide-react'
import type { Stage } from '../../packages/contracts/model.ts'
import { stagesText } from '../../apps/web/src/labels.ts'
import './follow.css'
export type Relation = {
  id: string
  title: string
  stage: Stage
  direction: 'origin' | 'followUp'
  via: 'scope' | 'incident'
  subject: string
  reason: string
  originVersion?: number
}

export function LinkRows({ items, visit }: { items: Relation[]; visit: (id: string) => void }) {
  return (
    <div className="follow-list">
      {items.map((link) => {
        const origin = link.direction === 'origin'
        const Icon = origin ? CornerLeftUp : CornerDownRight
        return (
          <button
            key={[link.via, link.direction, link.subject].join('/')}
            type="button"
            className="follow-row"
            onClick={() => visit(link.id)}
          >
            <small>
              <Icon size={13} aria-hidden />
              {origin ? '原需求' : '跟进项'} · {link.id} · {stagesText[link.stage]}
            </small>
            <span>
              {link.title}
              <ChevronRight size={14} aria-hidden />
            </span>
            <small>
              {link.via === 'incident' ? '事件' : '变更 · 原需求版本 ' + link.originVersion} ·{' '}
              {link.reason}
            </small>
          </button>
        )
      })}
    </div>
  )
}

export function RelatedPanel({
  items,
  total,
  create,
  all,
  visit,
}: {
  items: Relation[]
  total: number
  create?: () => void
  all: () => void
  visit: (id: string) => void
}) {
  if (!total && !create) return null
  return (
    <section className="follow-panel">
      <div className="separator" />
      <div className="follow-heading">
        <h4>关联需求</h4>
        {create && (
          <button className="link" type="button" onClick={create}>
            <Plus size={13} />
            新建跟进
          </button>
        )}
      </div>
      {items.length > 0 ? (
        <LinkRows visit={visit} items={items} />
      ) : (
        <p>暂无关联。范围变化时可单独跟进。</p>
      )}
      {total > 0 && (
        <button type="button" className="link follow-more" onClick={all}>
          查看全部关联（{total}）<ChevronRight size={14} />
        </button>
      )}
    </section>
  )
}

export function OriginField({ item }: { item: { id: string; version: number; title: string } }) {
  return (
    <section className="origin-field">
      <strong>
        {item.id} · 版本 {item.version}
      </strong>
      <span>{item.title}</span>
      <p>新需求单独确认和评审。原需求、任务和交付记录保持不变。</p>
      <label>
        跟进原因
        <input
          name="followReason"
          required
          maxLength={180}
          placeholder="新增了什么范围，为什么要跟进？"
        />
      </label>
    </section>
  )
}
