import {
  useRef,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
  type FormEvent,
} from 'react'
import {
  ArrowLeft,
  ChevronRight,
  ClipboardCheck,
  MessagesSquare,
  RefreshCw,
  ExternalLink,
} from 'lucide-react'
import './replies-view.css'
export type ReplyRef = { id: string; version: number }
export type ReplyItem = ReplyRef & { title: string; stage: string }
export type ReplyMode =
  'answer' | 'follow' | 'unlinked' | 'inactive' | 'withdrawn' | 'blocked' | 'noQuestions'
export type ReplyRow = ReplyRef & {
  provider: 'github' | 'feishu'
  postedAt: string
  source: string
  original: string
  author: string
  text: string
  url?: string
  item?: ReplyItem
  mode: ReplyMode
  questions: { id: string; question: string }[]
  decision?: {
    outcome: 'answered' | 'excluded' | 'dismissed' | 'followed'
    questionId?: string
    at: string
    by: string
    note: string
    requirement?: string
  }
}
export type ReplyPage = { items: ReplyRow[]; more: boolean }
export type ReplyAction =
  | { type: 'intake.dismissReply'; id: string; version: number; reason: string }
  | {
      type: 'requirement.answer'
      id: string
      version: number
      questionId: string
      outcome: 'answered' | 'excluded'
      note: string
      reply: ReplyRef
    }
export const replyPageSize = 10

type Props = {
  Modal: ComponentType<{ title: string; close: () => void; busy?: boolean; children: ReactNode }>
  close: () => void
  scope?: string
  load: (reviewed: boolean, offset: number) => Promise<ReplyPage>
  act: (action: ReplyAction, key: string) => Promise<unknown>
  visit: (id: string) => void
  follow: (origin: ReplyItem, reply: ReplyRow) => void
}
const emptyDraft = { question: '', outcome: 'answered', answer: '', reason: '' }
const labels = { answered: '已采纳', excluded: '本期不做', followed: '已跟进', dismissed: '已忽略' }
const help = {
  unlinked: '请先在收件箱关联原消息，再回来处理回复。',
  inactive: '来源或授权已变化。请先核对接入设置和原消息。',
  withdrawn: '原需求已撤回，当前无法采纳或跟进。',
  blocked: 'AI 执行期间暂停修改。结束后请刷新。',
  noQuestions: '原需求暂无待澄清问题。请先在需求概览补充问题。',
  follow: '原需求已确认。新范围需单独跟进，原记录保持不变。',
  answer: '请核对外部原文，另写内部结论。不会发送给业务方。',
}
const format = (at: string) => new Date(at).toLocaleString('zh-CN', { hour12: false })
const provider = (row: Pick<ReplyRow, 'provider'>) =>
  row.provider === 'github' ? 'GitHub' : '飞书'
export function RepliesButton({ count, open }: { count?: number; open: () => void }) {
  return (
    <button type="button" className="outline replies-button" onClick={open}>
      <MessagesSquare size={15} aria-hidden />
      业务回复{count ? <b>{count}</b> : null}
    </button>
  )
}

export function ReplyReference({ id }: { id: string }) {
  return <span className="rp-reference">业务回复 #{id.slice(0, 8)}</span>
}

export function ReplyEvidence({ row }: { row: ReplyRow }) {
  return (
    <section className="reply-evidence" aria-label="外部回复原文">
      <div className="rp-line">
        <strong>
          {provider(row)} · {row.source}
        </strong>
        {row.url && (
          <a href={row.url} target="_blank" rel="noreferrer">
            查看原评论
            <ExternalLink size={13} aria-hidden />
          </a>
        )}
      </div>
      <div className="rp-by">
        {row.author} · {format(row.postedAt)}
      </div>
      <p>{row.text}</p>
    </section>
  )
}
export function ReplyView({ Modal, close, scope, load, act, visit, follow }: Props) {
  const [reviewed, setReviewed] = useState(false)
  const [offset, page] = useState(0)
  const [generation, reload] = useState(0)
  const [result, show] = useState<ReplyPage>()
  const [row, read] = useState<ReplyRow>()
  const [broken, fail] = useState(false)
  const [busy, wait] = useState(false)
  const [dismiss, setDismiss] = useState(false)
  const [draft, edit] = useState(emptyDraft)
  const field = dismiss ? 'reason' : 'answer'
  const selected = row?.questions.find((q) => q.id === draft.question)
  const [issue, warn] = useState('')
  const [notice, tell] = useState('')
  const request = useRef<{ key: string; json: string } | undefined>(undefined)
  const heading = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<string | undefined>(undefined)
  const retry = useRef<HTMLButtonElement>(null)
  const pendingTab = useRef<HTMLButtonElement>(null)
  const note = useRef<HTMLTextAreaElement>(null)
  const fetchPage = useRef(load)
  fetchPage.current = load
  useEffect(() => {
    let active = true
    show(undefined)
    fail(false)
    fetchPage
      .current(reviewed, offset)
      .then((data) => {
        if (!active) return
        if (!data.items.length && offset > 0) page(offset - replyPageSize)
        else show(data)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [reviewed, offset, generation])
  useEffect(() => {
    if (row) heading.current?.focus()
    else if (broken) retry.current?.focus()
    else if (notice) pendingTab.current?.focus()
    else if (result && returnTo.current) {
      document.getElementById('rp-' + returnTo.current)?.focus()
      returnTo.current = undefined
    }
  }, [row, broken, result, notice])
  function reset() {
    read(undefined)
    edit(emptyDraft)
    warn('')
    setDismiss(false)
    request.current = undefined
  }
  function refresh() {
    reset()
    reload((x) => x + 1)
  }
  function tab(done: boolean) {
    tell('')
    setReviewed(done)
    page(0)
  }
  function toggle(flag: boolean) {
    setDismiss(flag)
    warn('')
    requestAnimationFrame(() => note.current?.focus())
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!row || busy) return
    const reason = draft[field].trim()
    if (!reason) {
      warn('请填写处理依据。')
      note.current?.focus()
      return
    }
    const ref = { id: row.id, version: row.version }
    let action: ReplyAction
    if (dismiss) action = { type: 'intake.dismissReply', ...ref, reason }
    else {
      if (!row.item || row.mode !== 'answer') return
      const questionId = draft.question
      if (!selected) {
        warn('请先选择待澄清问题。')
        return
      }
      action = {
        type: 'requirement.answer',
        id: row.item.id,
        version: row.item.version,
        questionId,
        outcome: draft.outcome === 'excluded' ? 'excluded' : 'answered',
        note: reason,
        reply: ref,
      }
    }
    const json = JSON.stringify(action)
    if (request.current?.json !== json) request.current = { json, key: crypto.randomUUID() }
    warn('')
    wait(true)
    try {
      await act(action, request.current.key)
      tell(dismiss ? '已忽略回复。' : '已记录结论和回复依据。')
      refresh()
    } catch (error) {
      warn(error instanceof Error ? error.message : '未能确认保存结果，请重试或刷新。')
    } finally {
      wait(false)
    }
  }
  const disabled = busy
  return (
    <Modal
      title={scope ? '业务回复 · ' + scope : '业务回复'}
      busy={busy}
      close={busy ? () => {} : close}
    >
      <div className="rp-root">
        {!row ? (
          <>
            <div className="rp-line rp-tabs">
              <div role="group" aria-label="回复状态">
                <button ref={pendingTab} aria-pressed={!reviewed} onClick={() => tab(false)}>
                  待处理
                </button>
                <button aria-pressed={reviewed} onClick={() => tab(true)}>
                  已处理
                </button>
              </div>
              <button
                className="link"
                onClick={() => {
                  tell('')
                  refresh()
                }}
              >
                <RefreshCw size={13} aria-hidden />
                刷新
              </button>
            </div>
            {notice && (
              <p className="rp-success" role="status">
                {notice}
              </p>
            )}
            {broken ? (
              <div className="rp-empty">
                <p role="alert">回复暂时无法加载。</p>
                <button ref={retry} className="outline" onClick={refresh}>
                  重试
                </button>
              </div>
            ) : !result ? (
              <p role="status" className="rp-empty">
                正在读取回复…
              </p>
            ) : result.items.length === 0 ? (
              <div className="rp-empty" role="status">
                <ClipboardCheck size={23} aria-hidden />
                <strong>{reviewed ? '还没有处理记录' : '没有待处理的回复'}</strong>
                <span>启用回流后，已核对来源的新回复会显示在这里。</span>
              </div>
            ) : (
              <>
                <ul className="rp-list">
                  {result.items.map((r) => (
                    <li key={r.id}>
                      <button
                        id={'rp-' + r.id}
                        type="button"
                        onClick={() => {
                          tell('')
                          read(r)
                        }}
                      >
                        <span className="rp-line">
                          <span className="rp-kind">{provider(r)}</span>
                          <strong>{r.source}</strong>
                          <time dateTime={r.postedAt}>{format(r.postedAt)}</time>
                        </span>
                        <span className="rp-excerpt">{r.text.slice(0, 160)}</span>
                        <span className="rp-row-destination">
                          {r.decision ? (
                            <b>
                              {labels[r.decision.outcome]} · {r.decision.by}
                            </b>
                          ) : (
                            <span>{r.author}</span>
                          )}
                          <span>{r.item?.id ?? '待关联原消息'}</span>
                        </span>
                        <ChevronRight className="rp-arrow" size={15} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
                {(!!offset || result.more) && (
                  <div className="rp-line rp-pages">
                    <button
                      className="outline"
                      disabled={!offset}
                      onClick={() => page(offset - replyPageSize)}
                    >
                      上一页
                    </button>
                    <small>第 {offset / replyPageSize + 1} 页</small>
                    <button
                      className="outline"
                      disabled={!result.more}
                      onClick={() => page(offset + replyPageSize)}
                    >
                      下一页
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <button
              ref={heading}
              type="button"
              className="link rp-back"
              disabled={disabled}
              onClick={() => {
                returnTo.current = row.id
                reset()
              }}
            >
              <ArrowLeft size={14} aria-hidden />
              返回列表
            </button>
            <ReplyEvidence row={row} />
            <div className="rp-context">
              <span>原消息 · {row.original}</span>
              {row.item && (
                <button
                  type="button"
                  className="link"
                  disabled={disabled}
                  onClick={() => visit(row.item!.id)}
                >
                  {row.item.id} · {row.item.title}
                  <ChevronRight size={14} aria-hidden />
                </button>
              )}
            </div>
            {row.decision ? (
              <section className="rp-decision">
                <strong>
                  {labels[row.decision.outcome]}
                  {row.decision.questionId ? ' · ' + row.decision.questionId : ''}
                </strong>
                <p>{row.decision.note}</p>
                <span>
                  {row.decision.by} · {format(row.decision.at)} · <ReplyReference id={row.id} />
                </span>
                {row.decision.outcome === 'followed' && row.decision.requirement && (
                  <button className="link" onClick={() => visit(row.decision!.requirement!)}>
                    跟进需求 · {row.decision.requirement}
                    <ChevronRight size={14} aria-hidden />
                  </button>
                )}
              </section>
            ) : (
              <form onSubmit={submit}>
                {!dismiss && <p className="rp-help">{help[row.mode]}</p>}
                {!dismiss && row.mode === 'answer' && (
                  <>
                    <label>
                      待澄清问题
                      <select
                        name="question"
                        required
                        value={draft.question}
                        onChange={(event) => edit({ ...draft, question: event.target.value })}
                        disabled={disabled}
                      >
                        <option value="">请选择问题</option>
                        {row.questions.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.id} · {q.question}
                          </option>
                        ))}
                      </select>
                    </label>
                    {selected && <p className="rp-question">{selected.question}</p>}
                    <label>
                      处理结论
                      <select
                        name="outcome"
                        value={draft.outcome}
                        onChange={(event) => edit({ ...draft, outcome: event.target.value })}
                        disabled={disabled}
                      >
                        <option value="answered">已答复</option>
                        <option value="excluded">本期不做</option>
                      </select>
                    </label>
                  </>
                )}
                {(dismiss || row.mode === 'answer') && (
                  <label key={dismiss ? 'dismiss' : 'answer'}>
                    {dismiss ? '忽略原因' : '业务结论或排除原因'}
                    <textarea
                      name="note"
                      value={draft[field]}
                      onChange={(event) => edit({ ...draft, [field]: event.target.value })}
                      ref={note}
                      required
                      disabled={disabled}
                      maxLength={1200}
                      rows={3}
                      placeholder={
                        dismiss ? '说明为什么不采纳这条回复' : '用自己的话说明规则、判断依据和范围'
                      }
                    />
                  </label>
                )}
                {issue && (
                  <div className="rp-error" role="alert">
                    {issue}{' '}
                    <button type="button" className="link" onClick={refresh}>
                      放弃编辑并刷新
                    </button>
                  </div>
                )}
                <div className="rp-line rp-actions">
                  <button
                    type="button"
                    className="link"
                    disabled={disabled}
                    onClick={() => toggle(!dismiss)}
                  >
                    {dismiss ? '取消忽略' : '忽略回复'}
                  </button>
                  {dismiss || row.mode === 'answer' ? (
                    <button className="primary" type="submit" disabled={disabled}>
                      {busy ? '正在保存…' : dismiss ? '确认忽略' : '记录澄清结论'}
                    </button>
                  ) : row.mode === 'follow' && row.item ? (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => follow(row.item!, row)}
                    >
                      新建跟进需求
                    </button>
                  ) : null}
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
