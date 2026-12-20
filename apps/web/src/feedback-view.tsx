import {
  useRef,
  useState,
  useEffect,
  type FormEvent,
  type ComponentType,
  type ReactNode,
} from 'react'
import { ArrowLeft, CheckCircle2, RefreshCw, Send, ShieldCheck } from 'lucide-react'
import type { QuestionChoice, QuestionMenu } from '../../../packages/contracts/feishu-questions.ts'
import { QuestionPreview } from './question-preview.tsx'
import { QuestionFields, QuestionStatus } from './question-fields.tsx'
import './feedback-view.css'
import type { Action, State, Receipt, Report } from '../../../packages/contracts/feedback.ts'
type Props = {
  historyOnly?: boolean
  close: () => void
  Modal: ComponentType<{ title: string; close: () => void; busy?: boolean; children: ReactNode }>
  load: () => Promise<Report>
  questions?: (source: string) => Promise<QuestionMenu>
  act: (input: Action) => Promise<Receipt>
}
const status: Record<State, string> = {
  sending: '正在发送',
  accepted: '平台已受理',
  rejected: '未发出',
  unknown: '结果待核对',
  confirmed: '已核实送达',
  missing: '已核实未发出',
}
function ReceiptRow({ receipt: r, select }: { receipt: Receipt; select?: (r: Receipt) => void }) {
  return (
    <article className="feedback-receipt">
      <div>
        <strong>{r.title}</strong>
        <small className={r.state === 'unknown' || r.state === 'rejected' ? 'bad' : ''}>
          {status[r.state]}
        </small>
      </div>
      <span>{r.target}</span>
      <small>
        {r.actor} · {new Date(r.at).toLocaleString('zh-CN', { hour12: false })} · 第 {r.attempts} 次
      </small>
      {r.reference && (
        <small>
          凭证编号 <code>{r.reference}</code>
        </small>
      )}
      <QuestionStatus direct={r.direct} />
      {r.reason && <p>{r.reason}</p>}
      {r.state === 'unknown' && select && (
        <button className="link" type="button" onClick={() => select(r)}>
          核对结果
        </button>
      )}
    </article>
  )
}
export function FeedbackView({ Modal, load, act, close, historyOnly, questions }: Props) {
  const [data, set] = useState<Report>()
  const [source, pick] = useState('')
  const [topic, choose] = useState('')
  const [choice, setChoice] = useState<QuestionChoice>()
  const [busy, wait] = useState(false)
  const [loading, start] = useState(true)
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  const [consent, check] = useState(false)
  const [receipt, focus] = useState<Receipt>()
  const [resolution, resolve] = useState<'confirmed' | 'missing'>('confirmed')
  const [reference, write] = useState('')
  const feedback = useRef<HTMLDivElement>(null)
  const target = historyOnly
    ? undefined
    : (data?.targets.find((t) => t.source === source) ?? data?.targets[0])
  const standard = target?.options.find((o) => o.topic === topic) ?? target?.options[0]
  const asking = topic === 'ask' && !!target?.canAsk && !!questions
  const option = asking ? choice : standard
  const valid =
    !historyOnly && !busy && !loading && consent && (receipt ? !!reference.trim() : option?.canSend)
  const alive = useRef(true)
  function locate() {
    requestAnimationFrame(() => feedback.current?.focus())
  }
  function reset() {
    check(false)
    tell('')
    fail('')
  }
  async function refresh() {
    start(true)
    fail('')
    check(false)
    setChoice(undefined)
    focus(undefined)
    try {
      const result = await load()
      if (alive.current) set(result)
    } catch {
      set(undefined)
      fail('暂时无法读取回告记录，请刷新后核对。')
    } finally {
      start(false)
    }
  }
  useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
    }
  }, [])
  function reconcile(row?: Receipt) {
    reset()
    setChoice(undefined)
    focus(row)
    write('')
    resolve('confirmed')
    locate()
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!valid) return
    const input: Action = receipt
      ? {
          action: 'reconcile',
          id: receipt.id,
          version: receipt.version,
          resolution,
          reference: reference.trim(),
        }
      : asking
        ? {
            action: 'ask',
            source: target!.source,
            questionId: choice!.questionId,
            template: choice!.template,
            review: choice!.review,
            confirmed: true,
          }
        : {
            action: 'send',
            source: target!.source,
            topic: standard!.topic,
            review: standard!.review,
          }
    wait(true)
    reset()
    try {
      const r = await act(input)
      tell(status[r.state] + (r.reference ? ' · ' + r.reference : '') + '。' + (r.reason ?? ''))
      await refresh()
    } catch (err) {
      set(undefined)
      fail(err instanceof Error ? err.message : '操作结果尚未确认，请刷新核对。')
    } finally {
      wait(false)
      locate()
    }
  }
  return (
    <Modal title={historyOnly ? '回告记录' : '业务反馈'} busy={busy} close={close}>
      <form className="form-frame feedback-form" onSubmit={submit}>
        <div className="form-fields">
          <fieldset disabled={busy || loading}>
            <div tabIndex={-1} ref={feedback} className="feedback-focus">
              {error && (
                <p role="alert" className="feedback-warning">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="feedback-notice">
                  {notice}
                </p>
              )}
              {receipt && <h3>核对平台记录</h3>}
            </div>
            {loading ? (
              <p role="status">正在核对可用来源和发送记录…</p>
            ) : !data ? (
              <button type="button" className="outline" onClick={refresh}>
                <RefreshCw size={15} />
                重新读取
              </button>
            ) : receipt ? (
              <>
                <ReceiptRow receipt={receipt} />
                <p>请先查看渠道记录。提交核对结果只更新回告状态，不会发出消息。</p>
                <label>
                  核对结果
                  <select
                    value={resolution}
                    onChange={(e) => {
                      resolve(e.target.value as typeof resolution)
                      check(false)
                    }}
                  >
                    <option value="confirmed">已在平台查到消息</option>
                    <option value="missing">确认未发出，可重新发送</option>
                  </select>
                </label>
                <label>
                  核对凭证编号
                  <input
                    value={reference}
                    required
                    maxLength={128}
                    pattern="[A-Za-z0-9_.:\/\-]{1,128}"
                    title="仅限字母、数字、下划线、点、冒号、斜线或连字符"
                    autoComplete="off"
                    onChange={(e) => {
                      write(e.target.value)
                      check(false)
                    }}
                    placeholder="消息编号或内部核查单号"
                  />
                </label>
                <label className="feedback-check">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => check(e.target.checked)}
                  />
                  我已核对原渠道的记录
                </label>
              </>
            ) : (
              <>
                {target ? (
                  <>
                    <label>
                      发送到
                      <select
                        aria-label="发送到"
                        value={target.source}
                        onChange={(e) => {
                          reset()
                          setChoice(undefined)
                          pick(e.target.value)
                          choose('')
                        }}
                      >
                        {data.targets.map((t) => (
                          <option key={t.source} value={t.source}>
                            {t.target}
                          </option>
                        ))}
                      </select>
                    </label>
                    {target.target.length > 22 && <p className="feedback-help">{target.target}</p>}
                    {target.issue ? (
                      <p className="feedback-help">{target.issue}</p>
                    ) : (
                      standard && (
                        <>
                          <label>
                            反馈内容
                            <select
                              aria-label="反馈内容"
                              value={asking ? 'ask' : standard.topic}
                              onChange={(e) => {
                                reset()
                                setChoice(undefined)
                                choose(e.target.value)
                              }}
                            >
                              {target.options.map((o) => (
                                <option key={o.topic} value={o.topic}>
                                  {o.title}
                                </option>
                              ))}
                              {target.canAsk && questions && <option value="ask">逐题追问</option>}
                            </select>
                          </label>
                          {asking ? (
                            <>
                              <QuestionFields
                                key={target.source}
                                source={target.source}
                                load={questions}
                                select={(value) => {
                                  setChoice(value)
                                  check(false)
                                }}
                              />
                              {choice && (
                                <QuestionPreview
                                  destination={target.target}
                                  value={choice}
                                  consent={consent}
                                  agree={check}
                                />
                              )}
                            </>
                          ) : (
                            <>
                              <div className="feedback-preview">
                                <strong>
                                  <ShieldCheck size={15} />
                                  对外全文
                                </strong>
                                <p>{standard.message}</p>
                              </div>
                              <p className="feedback-help">
                                仅发送以上文字至所选来源。平台受理不代表对方已读。
                              </p>
                            </>
                          )}
                          {option?.state && (
                            <p role="status">
                              {asking ? '本题本轮' : '本条反馈'} · {status[option.state]}
                              {!option.canSend && ['rejected', 'missing'].includes(option.state)
                                ? ' · 已达重试上限'
                                : ''}
                            </p>
                          )}
                        </>
                      )
                    )}
                  </>
                ) : (
                  <p>
                    {historyOnly
                      ? '需求已撤回，仅供查看历史回告。'
                      : '暂无可回告的工单或会话。请先在接入配置中启用业务回告，再关联新的渠道消息。'}
                  </p>
                )}
                <div className="feedback-history">
                  <div>
                    <h3>发送记录</h3>
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        tell('')
                        void refresh()
                      }}
                    >
                      <RefreshCw size={14} />
                      刷新记录
                    </button>
                  </div>
                  {data.history.length ? (
                    data.history.map((row) => (
                      <ReceiptRow
                        key={row.id + '/' + row.version}
                        receipt={row}
                        select={historyOnly ? undefined : reconcile}
                      />
                    ))
                  ) : (
                    <p>暂无发送记录。</p>
                  )}
                </div>
              </>
            )}
          </fieldset>
        </div>
        {!receipt && !asking && option?.canSend && !loading && (
          <label className="feedback-check">
            <input
              type="checkbox"
              checked={consent}
              disabled={busy}
              onChange={(e) => check(e.target.checked)}
            />
            我已确认接收方和对外全文
          </label>
        )}
        <footer className="actions">
          {receipt ? (
            <button type="button" className="outline" disabled={busy} onClick={() => reconcile()}>
              <ArrowLeft size={14} />
              返回
            </button>
          ) : (
            <button className="outline" type="button" disabled={busy} onClick={close}>
              完成
            </button>
          )}
          <span className="grow" />
          {receipt ? (
            <button type="submit" disabled={!valid} className="primary">
              <CheckCircle2 size={15} />
              保存核对
            </button>
          ) : (
            option?.canSend && (
              <button type="submit" className="primary" disabled={!valid}>
                <Send size={15} />
                {busy ? '发送中…' : option.state ? '重新发送' : '确认发送'}
              </button>
            )
          )}
        </footer>
      </form>
    </Modal>
  )
}
