import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, FilePenLine, MessagesSquare, ShieldCheck } from 'lucide-react'
import { bytes, type Host, type ResponseValue, type Session } from './host.ts'
import { date, type Apply } from './ui.tsx'
import './decisions.css'

type Question = {
  question: string
  multiSelect: boolean
  options: { label: string; description: string }[]
}
type Prompt =
  | {
      id: string
      tool: 'Edit' | 'Write'
      path: string
      bytes: number
      removed: number
      all: boolean
    }
  | { id: string; tool: 'AskUserQuestion'; questions: Question[] }
type Item = { sessionId: string; turnId: string; expiresAt: number; request: Prompt }
type Inbox = {
  now: number
  items: Item[]
  recent: {
    id: string
    sessionId: string
    tool: Prompt['tool']
    state: 'allowed' | 'denied' | 'expired' | 'cancelled'
    updatedAt: number
  }[]
}
const states = { allowed: '已同意', denied: '已拒绝', expired: '已过期', cancelled: '已取消' }
const tools = { AskUserQuestion: '提问', Write: '写入文件', Edit: '编辑文件' }

export function useInbox(
  host: Host,
  project: string,
  user: string,
  running: boolean,
  open: boolean,
) {
  const enabled = running || open
  const query = useQuery({
    queryKey: ['inbox', project, user, enabled],
    queryFn: ({ signal }) => host.resource<Inbox>(project, 'inbox', 'current', signal),
    enabled,
    retry: false,
    refetchInterval: enabled ? (open ? 2000 : 2600) : false,
    gcTime: 0,
  })
  return query
}

function valid(a?: ResponseValue) {
  if (!a) return false
  return 'choices' in a
    ? a.choices.length > 0
    : !!a.text.trim() &&
        bytes(a.text) <= 1024 &&
        !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(a.text)
}
function Choice({
  q,
  index,
  value,
  change,
  disabled,
}: {
  q: Question
  index: number
  value?: ResponseValue
  change: (value: ResponseValue) => void
  disabled: boolean
}) {
  const choices = value && 'choices' in value ? value.choices : []
  const text = value && 'text' in value ? value.text : undefined
  return (
    <fieldset disabled={disabled}>
      <legend>
        <span>{index + 1}.</span> <bdi>{q.question}</bdi>{' '}
        <small>{q.multiSelect ? '多选' : '单选'}</small>
      </legend>
      {q.options.map((o, i) => (
        <label className="decision-choice" key={i}>
          <input
            type={q.multiSelect ? 'checkbox' : 'radio'}
            name={'option-' + index}
            checked={choices.includes(i)}
            onChange={(e) => {
              const next = e.target.checked ? [...choices, i] : choices.filter((n) => n !== i)
              change({ choices: q.multiSelect ? next : [i] })
            }}
          />
          <span>
            <bdi>{o.label}</bdi>
            {o.description && (
              <small>
                <bdi>{o.description}</bdi>
              </small>
            )}
          </span>
        </label>
      ))}
      <label className="decision-choice">
        <input
          type={q.multiSelect ? 'checkbox' : 'radio'}
          name={'option-' + index}
          checked={text !== undefined}
          onChange={(e) => change(e.target.checked ? { text: '' } : { choices: [] })}
        />
        自己填写
      </label>
      {text !== undefined && (
        <>
          <input
            aria-label={'第 ' + (index + 1) + ' 题的补充回答'}
            autoComplete="off"
            placeholder="请输入回答，请勿填写密钥或凭证"
            value={text}
            maxLength={1024}
            onChange={(e) => change({ text: e.target.value })}
          />
          {text && !valid(value) && <small role="alert">请填写最多 1,024 字节的单行纯文本。</small>}
        </>
      )}
    </fieldset>
  )
}

function Request({
  item,
  offset,
  apply,
  busy,
  title,
  member,
  done,
}: {
  item: Item
  offset: number
  apply: Apply
  busy: boolean
  title: string
  member?: string
  done: () => void
}) {
  const { request: r, expiresAt } = item
  const [answers, setAnswers] = useState<ResponseValue[]>([])
  const [now, clock] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.ceil((expiresAt - offset - now) / 1000))
  const ask = r.tool === 'AskUserQuestion'
  const complete = !ask || r.questions.every((_, i) => valid(answers[i]))
  const submit = (allow: boolean) => {
    if (busy || expiresAt <= Date.now() + offset || (allow && !complete)) return
    void apply(
      {
        type: 'turn.respond',
        id: item.turnId,
        requestId: r.id,
        allow,
        ...(allow && ask ? { answers } : {}),
      },
      done,
    )
  }
  return (
    <section className="decision-request">
      <div className="row between">
        <strong>
          {ask ? <MessagesSquare /> : <FilePenLine />}
          {tools[r.tool]}
        </strong>
        <span role="timer">
          剩余 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </span>
      </div>
      <small>
        <bdi>{title}</bdi>
        {member && (
          <>
            {' '}
            · <bdi>{member}</bdi>
          </>
        )}{' '}
        · Claude Code · {item.turnId.slice(0, 8)}
      </small>
      {seconds <= 0 ? (
        <p role="status">请求已过期，未授权。</p>
      ) : (
        <>
          {ask ? (
            <div className="decision-questions">
              <p>以下是成员提出的问题。仅向本次工具调用提交回答，请勿填写口令和凭证。</p>
              {r.questions.map((q, i) => (
                <Choice
                  key={i}
                  q={q}
                  index={i}
                  disabled={busy}
                  value={answers[i]}
                  change={(v) =>
                    setAnswers((prev) => {
                      const a = prev.slice()
                      a[i] = v
                      return a
                    })
                  }
                />
              ))}
            </div>
          ) : (
            <div className="decision-file">
              <code dir="ltr">{r.path}</code>
              <small>
                {r.tool === 'Write'
                  ? '新建或覆盖整个文件'
                  : (r.all ? '替换所有匹配项' : '替换一处') +
                    ' · 每处移除 ' +
                    r.removed.toLocaleString() +
                    ' 字节'}{' '}
                · {r.all ? '每处' : ''}写入 {r.bytes.toLocaleString()} 字节
              </small>
              <p>这里只列出操作范围，未展示完整改动。允许后，执行节点可以修改这个文件。</p>
            </div>
          )}
          <div className="actions">
            <button disabled={busy} onClick={() => submit(false)}>
              拒绝
            </button>
            <button className="primary" disabled={busy || !complete} onClick={() => submit(true)}>
              {ask ? '提交回答' : '仅允许这一次'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

export function DecisionPanel({
  inbox,
  sessions,
  member,
  apply,
  busy,
  done,
}: {
  inbox: ReturnType<typeof useInbox>
  sessions: Session[]
  member?: (id: string) => string | undefined
  apply: Apply
  busy: boolean
  done: () => void
}) {
  const { data, dataUpdatedAt } = inbox
  // Freeze the first reviewed ID. Never replace an open approval with a new one.
  const [selected, select] = useState(data?.items[0]?.request.id)
  const first = data?.items[0]?.request.id
  useEffect(() => {
    if (first && !selected) select(first)
  }, [selected, first])
  const entry = data?.items.find(({ request }) => request.id === selected)
  const title = (id: string) => sessions.find((s) => s.id === id)?.title ?? '会话 ' + id.slice(0, 8)
  if (inbox.isError)
    return (
      <div className="error" role="alert">
        待办未同步，暂时无法提交。<button onClick={() => void inbox.refetch()}>重试</button>
      </div>
    )
  if (!data) return <p role="status">正在核对待办…</p>
  return (
    <div className="decision-panel">
      {entry ? (
        <Request
          key={entry.request.id}
          item={entry}
          offset={data.now - dataUpdatedAt}
          title={title(entry.sessionId)}
          member={member?.(entry.turnId)}
          {...{ apply, busy, done }}
        />
      ) : (
        <>
          <p role="status">
            <ShieldCheck />
            {selected ? '这条请求已处理或失效。' : '没有需要你确认的操作。'}
          </p>
          {first && <button onClick={() => select(first)}>查看下一条待办</button>}
        </>
      )}
      {!!data.recent.length && (
        <details open={!entry}>
          <summary>
            最近处理 · {data.recent.length}
            <ChevronDown />
          </summary>
          <small>同意仅授权单次请求，执行结果请查看对应会话。</small>
          {data.recent.map((row) => (
            <div key={row.id} className="decision-log">
              <span className="cut">
                <bdi>{title(row.sessionId)}</bdi>
                <small>
                  {date(row.updatedAt)} · {tools[row.tool]}
                </small>
              </span>
              <small>{states[row.state]}</small>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
