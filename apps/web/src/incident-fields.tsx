import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { allowed, coordinator, type Member } from '../../../packages/contracts/model.ts'
import {
  actionLimit,
  actionText,
  logKinds,
  reviewLimit,
  type IncidentSnapshot,
} from '../../../packages/contracts/incident-review.ts'
import { logNames, type Intent } from './incident-view.tsx'

const today = () => new Date().toISOString().slice(0, 10)
function Owner({
  staff,
  name,
  defaultOwner,
}: {
  staff: Member[]
  name: string
  defaultOwner?: string
}) {
  return (
    <label>
      负责人
      <select
        name={name}
        defaultValue={staff.some((m) => m.id === defaultOwner) ? defaultOwner : ''}
        required
      >
        <option value="">选择负责人</option>
        {staff.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name} · {m.id}
          </option>
        ))}
      </select>
    </label>
  )
}
function DueField({ name, due }: { name: string; due?: string }) {
  return (
    <label>
      截止日（UTC）
      <input
        type="date"
        min={today()}
        name={name}
        required
        defaultValue={due && due >= today() ? due : undefined}
      />
    </label>
  )
}
function PublishFields({ staff, snapshot }: { staff: Member[]; snapshot: IncidentSnapshot }) {
  const { reviews, actions } = snapshot
  const prev = reviews.at(-1)
  const [items, set] = useState<number[]>(actions.length ? [] : [0])
  const [cause, update] = useState<string>(
    reviews.length === reviewLimit - 1 ? 'confirmed' : (prev?.causeStatus ?? 'confirmed'),
  )
  const room = actionLimit - actions.length
  const pending = actions.filter((a) => a.status === 'open').length
  const mustAdd = cause === 'investigating' && !pending
  const last = reviews.length === reviewLimit - 1
  return (
    <>
      {prev && (
        <label>
          修订理由
          <textarea
            required
            name="reason"
            maxLength={480}
            rows={2}
            placeholder="说明新证据或变化，旧版将保留"
          />
        </label>
      )}
      <label>
        实际影响
        <textarea
          required
          name="impact"
          defaultValue={prev?.impact}
          rows={2}
          maxLength={1200}
          placeholder="影响范围、时间段和用户体验"
        />
      </label>
      <label>
        原因状态
        <select
          name="causeStatus"
          value={cause}
          onChange={(e) => {
            update(e.target.value)
            if (e.target.value === 'investigating' && !items.length && !pending) set([0])
          }}
        >
          <option value="confirmed">已确认</option>
          <option value="investigating" disabled={last || (!room && !pending)}>
            待查 · 保留排查任务
          </option>
        </select>
      </label>
      {last && <p className="muted">这是最后一次修订。请核实原因后再发布。</p>}
      <label>
        原因与促成因素
        <textarea
          required
          name="cause"
          defaultValue={prev?.cause}
          maxLength={1200}
          rows={3}
          placeholder="分开写明证据与待排查的假设"
        />
      </label>
      <label>
        恢复依据
        <textarea
          required
          name="recovery"
          defaultValue={prev?.recovery}
          maxLength={1200}
          rows={2}
          placeholder="恢复措施、验证方式与结果"
        />
      </label>
      <h3>整改事项</h3>
      {actions.length > 0 && (
        <p className="muted">
          保留已有 {actions.length} 项，其中 {pending} 项待处理。调整分工或结项请返回记录页。
        </p>
      )}
      {items.map((id, n) => (
        <fieldset className="case-action" key={id}>
          <legend>新增整改 {n + 1}</legend>
          <label>
            整改标题
            <input
              name="title"
              maxLength={160}
              required
              type="text"
              placeholder="一项可验证的改变"
            />
          </label>
          <div className="case-grid">
            <Owner name="owner" staff={staff} />
            <DueField name="due" />
          </div>
          {(!mustAdd || items.length > 1) && (
            <button
              type="button"
              className="link"
              onClick={() => set(items.filter((x) => x !== id))}
            >
              <X size={14} />
              移除第 {n + 1} 项
            </button>
          )}
        </fieldset>
      ))}
      {!items.length && !actions.length && (
        <label>
          无需整改的理由
          <textarea
            rows={2}
            required
            maxLength={480}
            name="noAction"
            defaultValue={prev?.noAction}
          />
        </label>
      )}
      {room > items.length && (
        <button
          className="outline small"
          type="button"
          onClick={() => set([...items, (items.at(-1) ?? -1) + 1])}
        >
          <Plus size={14} />
          新增整改
        </button>
      )}
    </>
  )
}
const prompt = {
  log: '进展说明',
  handover: '交接说明',
  assign: '调整理由',
  report: '进展与验证证据',
  verify: '验证方式与结果',
  waive: '停止处理的理由',
  reopen: '重新打开的理由',
}
export function IncidentFields({
  intent,
  snapshot,
  staff,
}: {
  intent: Intent
  snapshot: IncidentSnapshot
  staff: Member[]
}) {
  const { incident: i } = snapshot
  const lead = i.coordinator ?? i.acknowledgedBy
  const owners = staff.filter(coordinator)
  if (intent.kind === 'follow')
    return (
      <div className="case-view">
        <h3>项目收件箱将收到以下正文</h3>
        <p className="case-snippet">{actionText(snapshot.actions)}</p>
        <p>
          只复制待整改的标题与期限。请确认标题中没有敏感信息。使用“运维复盘”署名，保留内部事件关联，每个事件仅可生成一次收件，后续变更不会同步。
        </p>
      </div>
    )
  return (
    <div className="case-view">
      <h3>{'action' in intent ? intent.action.id + ' · ' + intent.action.title : i.title}</h3>
      <p className="muted">项目成员可见。请勿填写密钥、原始日志或个人隐私信息。</p>
      {intent.kind === 'review' || intent.kind === 'correct' ? (
        <PublishFields snapshot={snapshot} staff={owners} />
      ) : (
        <>
          {intent.kind === 'log' && (
            <label>
              记录类型
              <select name="kind" defaultValue="mitigation">
                {logKinds.map((k) => (
                  <option key={k} value={k}>
                    {logNames[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {intent.kind === 'handover' && (
            <>
              <p>当前接手 · {lead?.name}</p>
              <label>
                交接给
                <select name="to" defaultValue="" required>
                  <option value="">选择在岗运维</option>
                  {staff
                    .filter((m) => allowed(m, 'operator') && m.id !== lead?.id)
                    .map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.name} · {m.id}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          {intent.kind === 'assign' && (
            <div className="case-grid">
              <Owner name="owner" staff={owners} defaultOwner={intent.action.owner.id} />
              <DueField name="due" due={intent.action.due} />
            </div>
          )}
          {intent.kind === 'reopen' && (
            <p>恢复原分工与期限。负责人已离岗或需要延期时，请在重新打开后调整分工。</p>
          )}
          <label>
            {prompt[intent.kind]}
            <textarea name="note" rows={4} required maxLength={480} />
          </label>
        </>
      )}
    </div>
  )
}
