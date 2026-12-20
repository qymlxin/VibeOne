import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowLeftRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CheckCheck,
  TriangleAlert,
} from 'lucide-react'
import { canTake, type Member } from '../../../packages/contracts/model.ts'
import { stagesText, roleText, permissionText } from './labels.ts'
import type { Modal as Dialog } from './ui.tsx'
import { handoverLimit, ownershipPageSize } from '../../../packages/contracts/ownership-limits.ts'
import type {
  Handover,
  Position,
  OwnershipFilter,
  OwnershipPage,
  Affected,
} from '../../../packages/contracts/ownership.ts'
import './ownership-view.css'

type Props = {
  Modal: typeof Dialog
  project: string
  members: Member[]
  stale: boolean
  initial?: OwnershipFilter & { name?: string }
  load: (filter: OwnershipFilter, offset: number) => Promise<OwnershipPage>
  save: (data: Handover, key: string) => Promise<unknown>
  close: () => void
  visit: (id: string, tasks: boolean) => void
}
const locks = {
  run: 'AI 正在执行或排队，请结束后交接。',
  dispatch: '发布或回滚等待回执，核对结果后可交接。',
  review: '分工已送审，需退回方案或等待评审结束。',
  stage: '当前阶段暂不能改派任务。',
}
const health = { missing: '成员已不可用', role: '权限不符', assigned: '' }
const who = (members: Member[], id: string) => members.find((m) => m.id === id)?.name ?? id
const describe = (m: Member) =>
  m.name + ' · ' + m.roles.map((r) => permissionText[r]).join('、') + ' · ' + m.id
const title = (p: Position) =>
  p.task ? p.task.id + ' · ' + roleText[p.task.role] + ' · ' + p.task.title : '需求负责人'
const code = (id: string, p: Position) => id + '/' + (p.task?.id ?? '')
type Choice = { item: Affected; position: Position }

export function WorkHandoverButton({
  open,
  label = '工作交接',
  compact = false,
}: {
  open: () => void
  label?: string
  compact?: boolean
}) {
  return (
    <button
      className={compact ? 'icon oh-action' : 'link oh-action'}
      title={label}
      aria-label={label}
      onClick={open}
      type="button"
    >
      <ArrowLeftRight size={15} aria-hidden />
      {!compact && label}
    </button>
  )
}
export function HandoverDialog({
  Modal,
  members,
  project,
  stale,
  initial,
  load,
  save,
  close,
  visit,
}: Props) {
  const [scope, filter] = useState(initial?.requirement ? '@item' : (initial?.member ?? ''))
  const [offset, jump] = useState(0)
  const [retry, refresh] = useState(0)
  const [pending, wait] = useState(true)
  const [error, report] = useState('')
  const [page, show] = useState<OwnershipPage>()
  const [selected, choose] = useState<string[]>([])
  const [review, confirm] = useState(false)
  const [person, assign] = useState('')
  const [reason, explain] = useState('')
  const [done, success] = useState<{ count: number; name: string }>()
  const [failed, fail] = useState('')
  const [busy, lock] = useState(false)
  const [frozen, freeze] = useState(false)
  const start = useRef<HTMLDivElement>(null)
  const writing = useRef(false)
  const submitted = useRef<{ body: string; key: string } | undefined>(undefined)
  const step = done ? 'done' : review ? 'review' : 'choose'
  useEffect(() => {
    start.current?.focus()
  }, [step, offset, retry])
  function reset() {
    choose([])
    confirm(false)
    report('')
    fail('')
    freeze(false)
    success(undefined)
    assign('')
    explain('')
    show(undefined)
    wait(true)
  }
  function reload() {
    reset()
    jump(0)
    refresh((v) => v + 1)
  }
  useEffect(() => {
    let live = true
    const query =
      scope === '@item' ? { requirement: initial?.requirement } : scope ? { member: scope } : {}
    load(query, offset).then(
      (result) => {
        if (!live) return
        if (offset && !result.items.length) {
          jump(0)
          return
        }
        show(result)
        wait(false)
      },
      () => {
        if (live) {
          report('暂时无法读取交接清单。')
          wait(false)
        }
      },
    )
    return () => {
      live = false
    }
  }, [load, offset, scope, initial?.requirement, retry])
  const items = page?.items ?? []
  const chosen: Choice[] = items.flatMap((item) =>
    item.positions
      .filter((p) => selected.includes(code(item.id, p)))
      .map((position) => ({ item, position })),
  )
  const choices = members.filter((m) =>
    chosen.every(({ position: p }) => p.from !== m.id && canTake(m, p.task?.role)),
  )
  const allowed = choices.some((m) => m.id === person)
  const ready =
    review && !busy && !frozen && !stale && allowed && reason.trim() && chosen.length > 0
  const missing = initial?.member && !members.some((m) => m.id === initial.member)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready || writing.current) return
    const input: Handover = {
      type: 'requirement.handover',
      owner: person,
      reason: reason.trim(),
      assignments: chosen.map(({ item, position: p }) => ({
        id: item.id,
        version: item.version,
        from: p.from,
        taskId: p.task?.id,
      })),
    }
    const body = JSON.stringify(input)
    if (submitted.current?.body !== body) submitted.current = { body, key: crypto.randomUUID() }
    writing.current = true
    lock(true)
    fail('')
    try {
      await save(input, submitted.current.key)
      success({ count: chosen.length, name: who(members, person) })
    } catch (err) {
      if (err instanceof TypeError) fail('连接失败，请原样重试，或刷新清单核对。')
      else {
        fail(err instanceof Error ? err.message : '交接未完成，请刷新清单。')
        freeze(true)
      }
    } finally {
      writing.current = false
      lock(false)
    }
  }
  const scopeName =
    scope === '@item'
      ? initial?.requirement
      : scope
        ? initial?.member === scope && initial?.name
          ? initial.name
          : who(members, scope)
        : '需交接'
  return (
    <Modal
      wide
      busy={busy}
      title="工作交接"
      close={() => {
        if (!writing.current) close()
      }}
    >
      <div className="oh-panel">
        <div className="oh-lead" tabIndex={-1} ref={start}>
          <span>{project}</span>
          <span>{step === 'choose' ? '1 · 选择职责' : done ? '交接完成' : '2 · 核对交接'}</span>
        </div>
        {done ? (
          <section className="oh-success">
            <CheckCheck size={24} aria-hidden />
            <strong>
              已交接 {done.count} 项职责给 {done.name}
            </strong>
            <p>已保留原分工记录和交接原因。账号权限不变。</p>
            <div className="oh-row">
              <button className="outline" onClick={reload}>
                继续交接
              </button>
              <button className="primary" onClick={close}>
                完成
              </button>
            </div>
          </section>
        ) : (
          <>
            {stale && (
              <p role="alert" className="oh-error">
                工作台信息已过期，刷新后再交接。
              </p>
            )}
            {review ? (
              <form onSubmit={submit}>
                <p className="oh-summary">
                  {scopeName} · 已选 {chosen.length}{' '}
                  项职责。仅更换负责人，保留原进度和已提交的评审记录。
                </p>
                <ol className="oh-list">
                  {chosen.map(({ item, position: p }) => (
                    <li key={code(item.id, p)}>
                      <strong>
                        {item.id} · {item.title}
                      </strong>
                      <div>
                        {title(p)} · 原负责人 {p.name ?? who(members, p.from)}
                        {(p.name || members.some((m) => m.id === p.from)) && ' · ' + p.from}
                      </div>
                    </li>
                  ))}
                </ol>
                {chosen.some(({ item }) => item.recheck) && (
                  <p className="oh-caution">
                    <TriangleAlert size={15} aria-hidden />
                    交接会更新需求版本，开发阶段送审前需按新版本重新核验构建。
                  </p>
                )}
                <label className="oh-field">
                  接手人
                  <select
                    aria-label="接手人"
                    required
                    value={allowed ? person : ''}
                    onChange={(e) => assign(e.target.value)}
                    disabled={busy || frozen || !choices.length}
                  >
                    <option value="">请选择接手人</option>
                    {choices.map((m) => (
                      <option key={m.id} value={m.id}>
                        {describe(m)}
                      </option>
                    ))}
                  </select>
                </label>
                {!choices.length ? (
                  <p className="oh-caution" role="status">
                    没有能接手全部职责的其他成员。请分批选择，或联系管理员补充合适的角色。
                  </p>
                ) : (
                  <p className="oh-help">仅显示能接手全部已选职责的其他成员。交接不会授予权限。</p>
                )}
                <label className="oh-field">
                  交接原因
                  <input
                    required
                    value={reason}
                    disabled={busy || frozen}
                    maxLength={480}
                    onChange={(e) => explain(e.target.value)}
                    placeholder="说明分工变化，保存在需求动态中"
                  />
                </label>
                {failed && (
                  <p className="oh-error" role="alert">
                    {failed}
                  </p>
                )}
                <div className="oh-actions">
                  <button
                    className="outline"
                    type="button"
                    onClick={() => {
                      fail('')
                      confirm(false)
                      assign('')
                      explain('')
                    }}
                    disabled={busy || frozen}
                  >
                    返回选择
                  </button>
                  {failed && (
                    <button type="button" className="link" onClick={reload} disabled={busy}>
                      刷新清单
                    </button>
                  )}
                  <button className="primary" type="submit" disabled={!ready}>
                    {busy ? '交接中…' : '确认交接 ' + chosen.length + ' 项'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="oh-controls">
                  <label className="oh-field">
                    查看范围
                    <select
                      aria-label="查看范围"
                      value={scope}
                      onChange={(e) => {
                        reset()
                        jump(0)
                        filter(e.target.value)
                      }}
                    >
                      <option value="">需交接 · 成员不可用或权限不符</option>
                      {initial?.requirement && (
                        <option value="@item">当前需求 · {initial.requirement}</option>
                      )}
                      {missing && (
                        <option value={initial!.member}>
                          {initial?.name} · {initial!.member}
                        </option>
                      )}
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {describe(m)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span>{page && page.total + ' 项在途需求'}</span>
                </div>
                {pending ? (
                  <p className="oh-blank" role="status">
                    正在核对指派…
                  </p>
                ) : error ? (
                  <div className="oh-blank" role="alert">
                    <p>{error}</p>
                    <button className="link" onClick={reload}>
                      重新加载
                    </button>
                  </div>
                ) : !page?.total ? (
                  <div className="oh-blank" role="status">
                    <p>{scope ? '此范围没有未完成的职责。' : '没有需要交接的职责。'}</p>
                    <p>可选择成员查看当前分工，提前安排交接。</p>
                  </div>
                ) : (
                  <>
                    <p className="oh-help">
                      只列出未交付需求及未完任务。一次最多选择当前页 {handoverLimit} 项职责。
                    </p>
                    {items.map((item) => (
                      <section className="oh-item" key={item.id}>
                        <div className="oh-heading">
                          <button
                            className="oh-title"
                            type="button"
                            onClick={() =>
                              visit(
                                item.id,
                                item.positions.every((p) => !!p.task),
                              )
                            }
                          >
                            <code>{item.id}</code> {item.title}
                            <ArrowUpRight size={14} aria-hidden />
                          </button>
                          <span>{stagesText[item.stage]}</span>
                        </div>
                        {item.positions.map((p) => {
                          const key = code(item.id, p)
                          const picked = selected.includes(key)
                          return (
                            <label className="oh-slot" key={key}>
                              <input
                                type="checkbox"
                                checked={picked}
                                disabled={
                                  stale || !!p.lock || (!picked && selected.length >= handoverLimit)
                                }
                                onChange={() =>
                                  choose(
                                    picked ? selected.filter((s) => s !== key) : [...selected, key],
                                  )
                                }
                              />
                              <span>
                                {title(p)}
                                {p.lock && <small>{locks[p.lock]}</small>}
                              </span>
                              <span title={p.from}>
                                {p.name ?? who(members, p.from)}
                                {p.health !== 'assigned' && (
                                  <small className="oh-caution">{health[p.health]}</small>
                                )}
                              </span>
                            </label>
                          )
                        })}
                      </section>
                    ))}
                    {page.total > ownershipPageSize && (
                      <div className="oh-pages">
                        <button
                          type="button"
                          className="icon"
                          aria-label="上一页"
                          disabled={!offset}
                          onClick={() => {
                            reset()
                            jump(Math.max(0, offset - ownershipPageSize))
                          }}
                        >
                          <ChevronLeft size={15} />
                        </button>
                        {offset + 1}–{offset + items.length} / {page.total}
                        <button
                          type="button"
                          className="icon"
                          aria-label="下一页"
                          disabled={offset + items.length >= page.total}
                          onClick={() => {
                            reset()
                            jump(offset + ownershipPageSize)
                          }}
                        >
                          <ChevronRight size={15} />
                        </button>
                      </div>
                    )}
                  </>
                )}
                <div className="oh-actions">
                  <button className="outline" type="button" onClick={close}>
                    取消
                  </button>
                  <button
                    className="primary"
                    type="button"
                    onClick={() => confirm(true)}
                    disabled={!chosen.length || stale}
                  >
                    核对交接 {chosen.length} 项
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
