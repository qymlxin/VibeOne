import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'
import {
  QuestionField,
  Clarifications,
  AnswerInput,
  QuestionHistory,
  QuestionInput,
} from '../../apps/web/src/clarify-view.tsx'
import { openQuestions, unresolved } from '../../packages/contracts/clarifications.ts'
const actor = { id: 'sample', name: '林知夏' }
const suggested = ['销量包含取消的订单吗？', '同价商品先后顺序怎么定？']
export function ClarifyStudy({ Modal }) {
  const [view, show] = useState(null),
    [dark, toggle] = useState(false),
    [items, set] = useState([]),
    [closed, lock] = useState(false),
    [error, setError] = useState(''),
    [busy, wait] = useState(false)
  const pending = openQuestions(items)
  const close = () => {
    if (!busy) {
      show(null)
      setError('')
    }
  }
  const submit = (e) => {
    e.preventDefault()
    const fields = new FormData(e.currentTarget)
    const note = String(fields.get('note') ?? '').trim(),
      at = new Date().toISOString()
    if (view === 'draft' || view === 'ask') {
      const questions = String(fields.get(view === 'draft' ? 'questions' : 'question'))
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean)
      if (questions.some((text) => items.some((q) => q.question === text)))
        return setError('问题已存在')
      set([
        ...items,
        ...questions.map((question, i) => ({
          id: 'Q-' + (items.length + i + 1),
          actor,
          at,
          question,
          decisions: [],
        })),
      ])
      close()
    } else {
      if (!note) return setError('请填写处理依据')
      wait(true)
      setTimeout(() => {
        set(
          items.map((q) =>
            q.id !== view.id
              ? q
              : {
                  ...q,
                  decisions: [...q.decisions, { at, actor, note, outcome: fields.get('outcome') }],
                },
          ),
        )
        wait(false)
        show(null)
        setError('')
      }, 160)
    }
  }
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>商品搜索结果排序</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            toggle(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <p>支持按价格、销量与时间排序。</p>
      {!closed && !items.length && (
        <button className="outline" onClick={() => show('draft')}>
          核对需求草稿
        </button>
      )}
      {!closed && (
        <button
          className="primary"
          onClick={() => (pending.length ? show(pending[0]) : lock(true))}
        >
          {pending.length ? '处理澄清' : '确认需求'}
        </button>
      )}
      {closed && <p>已确认</p>}
      <Clarifications items={items} onAdd={closed ? undefined : () => show('ask')} onView={show} />
      {view && (
        <Modal
          title={
            view === 'draft' ? '核对草稿' : view === 'ask' ? '补充问题' : '业务澄清 · ' + view.id
          }
          close={close}
        >
          {closed ? (
            <QuestionHistory q={view} />
          ) : (
            <form onSubmit={submit}>
              {view === 'draft' ? (
                <QuestionField initial={suggested} />
              ) : view === 'ask' ? (
                <QuestionInput />
              ) : (
                <AnswerInput q={view} />
              )}
              {error && <p role="alert">{error}</p>}
              <button type="submit" className="primary" disabled={busy}>
                {busy
                  ? '保存中'
                  : view === 'ask'
                    ? '添加问题'
                    : view === 'draft'
                      ? '保留问题'
                      : unresolved(view)
                        ? '记录结论'
                        : '重新打开'}
              </button>
            </form>
          )}
        </Modal>
      )}
    </main>
  )
}
