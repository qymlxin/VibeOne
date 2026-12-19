import { useState } from 'react'
import { Send } from 'lucide-react'
import {
  DirectQuestion,
  QuestionFields,
  QuestionStatus,
} from '../../apps/web/src/question-fields.tsx'
import { QuestionPreview } from '../../apps/web/src/question-preview.tsx'
import { ReplyEvidence } from '../../apps/web/src/replies-view.tsx'
import '../../apps/web/src/feedback-view.css'
import '../../apps/web/src/form-frame.css'

const data = [
  { id: 'Q-1', question: '账务系统里的哪些岗位允许查看门店明细？' },
  { id: 'Q-2', question: '内部未公开的结算规则，跨月退款按哪个月份记账？' },
]
const kinds = [
  ['scope', '业务范围', '本次需要覆盖哪些业务场景？哪些暂时不处理？'],
  ['access', '权限范围', '哪些角色可以使用？各自可以查看或修改哪些数据？'],
  ['time', '时间口径', '按哪个时间点和时区统计？跨日或跨月的记录如何归属？'],
  ['format', '数据格式', '需要哪些字段、格式和精度？请用虚构数据举例。'],
  ['errors', '异常处理', '数据缺失、重复或操作失败时，期望如何处理？'],
  ['criteria', '验收结果', '完成操作后应该看到什么结果？请用虚构数据举例。'],
]
const item = 'SHOP-132',
  source = 'feishu-original'
function option(questionId, [template, title, body], blocked) {
  return {
    questionId,
    template,
    title,
    message:
      '【VibeOne · ' +
      item +
      ' · ' +
      questionId +
      '】' +
      body +
      '请原发送人直接回复本条，群内请同时 @ 本机器人。请勿发敏感信息。',
    canSend: !blocked,
    review: 'study',
    state: blocked ? 'unknown' : undefined,
  }
}
const delay = () => new Promise((r) => setTimeout(r, 340))
const reply = {
  provider: 'feishu',
  text: '跨月退款按实际完成时间算，采用北京时间。',
  author: '原消息发送人',
  postedAt: '2026-12-18T12:13:20Z',
  source: '原消息回复',
}
export function FeishuStudy({ Modal }) {
  const [mode, open] = useState(''),
    [state, simulate] = useState('正常'),
    [theme, dark] = useState(false),
    [sent, record] = useState()
  const [channel, choose] = useState(source),
    [topic, route] = useState('progress'),
    [value, set] = useState(),
    [consent, agree] = useState(false),
    [busy, wait] = useState(false)
  const [row, inspect] = useState(false)
  const destination =
    state === '长题'
      ? '飞书 · oc_' + 'x'.repeat(80) + ' · om_' + 'y'.repeat(80)
      : '飞书 · oc_sales · om_original'
  const active = topic === 'ask' && channel === source
  const eligible = active && value?.canSend
  function change(v) {
    agree(false)
    set(v)
  }
  function close() {
    if (!busy) {
      open('')
      route('progress')
      choose(source)
      change()
      inspect(false)
    }
  }
  async function load(id) {
    await delay()
    if (state === '失败') {
      simulate('正常')
      throw Error()
    }
    return {
      source: id,
      questions:
        state === '空白'
          ? []
          : data.map((q) => ({
              ...q,
              question: state === '长题' ? q.question + 'X'.repeat(400) : q.question,
              options: kinds.map((k) => option(q.id, k, state === '待核实')),
            })),
    }
  }
  const current = sent ?? option('Q-2', kinds[2])
  return (
    <main className="intake-study">
      <div className="intake-test">
        <h1>需求来源</h1>
        <button
          className="outline"
          onClick={() => {
            document.documentElement.dataset.theme = theme ? 'light' : 'dark'
            dark(!theme)
          }}
        >
          切换主题
        </button>
        <select
          aria-label="模拟状态"
          value={state}
          onChange={(e) => {
            simulate(e.target.value)
            record(undefined)
          }}
        >
          {['正常', '长题', '待核实', '空白', '失败', '无凭据'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="outline" onClick={() => open('ask')}>
          业务反馈
        </button>
        <button className="outline" onClick={() => open('reply')}>
          业务回复
        </button>
      </div>
      {mode === 'ask' && (
        <Modal title="业务反馈" close={close}>
          <form
            className="form-frame feedback-form"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!eligible || !consent || busy) return
              wait(true)
              await delay()
              wait(false)
              record(value)
              change()
              route('progress')
            }}
          >
            <div className="form-fields">
              <fieldset disabled={busy}>
                <label>
                  发送到
                  <select
                    aria-label="发送到"
                    value={channel}
                    onChange={(e) => {
                      choose(e.target.value)
                      change()
                      route('progress')
                    }}
                  >
                    <option value={source}>{destination}</option>
                    <option value="github">GitHub · shop/app #202</option>
                  </select>
                </label>
                <label>
                  反馈内容
                  <select
                    aria-label="反馈内容"
                    value={topic}
                    onChange={(e) => {
                      route(e.target.value)
                      change()
                    }}
                  >
                    <option value="progress">进度回告</option>
                    <option value="scenario">补充场景</option>
                    <option value="criteria">补充验收标准</option>
                    {channel === source && <option value="ask">逐题追问</option>}
                  </select>
                </label>
                {active ? (
                  <QuestionFields load={load} source={channel} select={change} />
                ) : (
                  <p>已收到您的反馈，正在确认需求。</p>
                )}
                {active && value && (
                  <>
                    <QuestionPreview
                      destination={destination}
                      value={value}
                      consent={consent}
                      agree={agree}
                    />
                    {!eligible && <p role="status">本条反馈 · 结果待核对</p>}
                  </>
                )}
                <div className="feedback-history">
                  <h3>发送记录</h3>
                  {sent ? (
                    <article className="feedback-receipt">
                      <strong>
                        {sent.questionId} · {sent.title}
                      </strong>
                      <p>平台已受理</p>
                      <QuestionStatus direct={state !== '无凭据'} />
                    </article>
                  ) : (
                    <p>暂无发送记录。</p>
                  )}
                </div>
              </fieldset>
            </div>
            <footer className="actions">
              <button type="button" className="outline" disabled={busy} onClick={close}>
                完成
              </button>
              {eligible && (
                <button type="submit" className="primary" disabled={!consent || busy}>
                  <Send size={15} aria-hidden />
                  {busy ? '发送中…' : '确认发送'}
                </button>
              )}
            </footer>
          </form>
        </Modal>
      )}
      {mode === 'reply' && (
        <Modal title="业务回复" close={close}>
          <div className="rp-root">
            {row ? (
              <>
                <button className="link rp-back" onClick={() => inspect(false)}>
                  返回列表
                </button>
                <ReplyEvidence row={reply} />
                {state !== '无凭据' && <DirectQuestion question={current} />}
                <div className="rp-context">
                  <span>原消息 · 门店对账需要导出退款明细。</span>
                </div>
                <form>
                  <label>
                    待澄清问题
                    <select aria-label="待澄清问题" defaultValue="">
                      <option value="">请选择问题</option>
                      {data.map((q) => (
                        <option value={q.id} key={q.id}>
                          {q.id} · {q.question}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    业务结论或排除原因
                    <textarea aria-label="业务结论或排除原因" rows={3} />
                  </label>
                </form>
              </>
            ) : (
              <ul className="rp-list">
                <li>
                  <button onClick={() => inspect(true)}>
                    <span className="rp-line">
                      <span className="rp-kind">飞书</span>
                      <strong>
                        {state === '无凭据' ? reply.source : '直接回复 ' + current.questionId}
                      </strong>
                    </span>
                    <span className="rp-excerpt">{reply.text}</span>
                  </button>
                </li>
              </ul>
            )}
          </div>
        </Modal>
      )}
    </main>
  )
}
