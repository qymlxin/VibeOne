import { useState } from 'react'
import { CopyList, ExcerptConsent, prepareCopies } from '../../apps/web/src/excerpt-view.tsx'
import { OriginalList } from '../../apps/web/src/draft-review.tsx'
import '../../apps/web/src/form-frame.css'

const samples = [
  {
    id: 'a',
    version: 1,
    channel: '钉钉',
    author: '陈经理',
    when: '今天 10:26',
    origin: '门店结算',
    text: '内线 5816\r\n门店经理可导出本店月度账单。',
  },
  {
    id: 'b',
    version: 1,
    channel: '飞书',
    author: '林星',
    when: '今天 10:42',
    origin: '采购与仓库',
    text: '导出时保留退款行。请联系 me@example.org。退款应显示为负数。',
  },
]
export function ExcerptStudy({ Modal }) {
  const [mode, open] = useState(''),
    [active, edit] = useState(),
    [choices, choose] = useState(new Map()),
    [accepted, accept] = useState(false),
    [state, set] = useState('正常'),
    [busy, wait] = useState(false),
    [failed, fail] = useState(false),
    [dark, theme] = useState(false)
  const entries =
    state === '超长' ? samples.map((e) => ({ ...e, text: e.text + '长'.repeat(17500) })) : samples
  const copies = prepareCopies(entries, choices)
  const close = () => {
    if (!busy) {
      open('')
      edit()
      accept(false)
      fail(false)
    }
  }
  const changed = state === '地址变化'
  const disabled = active !== undefined || changed || busy || !accepted || copies.invalid || failed
  return (
    <main className="intake-study">
      <div className="intake-test">
        <h1>收件箱</h1>
        <button
          type="button"
          className="outline"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
        <select
          aria-label="模拟状态"
          value={state}
          onChange={(event) => {
            set(event.target.value)
            choose(new Map())
          }}
        >
          {['正常', '地址变化', '超长', '失败'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="primary" onClick={() => open('consent')}>
          AI 整理
        </button>
      </div>
      <OriginalList entries={entries} />
      {mode === 'consent' && (
        <Modal title="核对发送内容" close={close}>
          <form
            className="form-frame"
            onSubmit={(event) => {
              event.preventDefault()
              if (disabled) return
              wait(true)
              setTimeout(() => {
                wait(false)
                if (state === '失败') fail(true)
                else open('receipt')
              }, 550)
            }}
          >
            <div className="form-fields">
              <fieldset disabled={busy}>
                <ExcerptConsent
                  service="https://draft.team.example"
                  copies={copies}
                  changed={changed}
                  checked={accepted}
                  accept={accept}
                  editor={{
                    active,
                    change: (i) => {
                      accept(false)
                      edit(i)
                    },
                    revise: (key, ranges) => {
                      accept(false)
                      choose(new Map(choices).set(key, ranges))
                    },
                    locked: failed,
                  }}
                />
              </fieldset>
              {failed && (
                <p role="alert" className="error">
                  未收到有效草稿，请核对请求记录。
                </p>
              )}
            </div>
            <footer className="actions">
              <button type="button" className="outline" disabled={busy} onClick={close}>
                取消
              </button>
              <button type="submit" className="primary" disabled={disabled}>
                {busy ? '正在发送…' : '发送至企业接口'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {mode === 'receipt' && (
        <Modal title="建单时的整理草稿" close={close}>
          <div className="draft-readout">
            <div className="draft-body">
              <small>企业接口 · 沈仪 · 今天 10:44</small>
              <strong>按门店导出月度账单</strong>
              <p>仅向整理服务发送以下副本。本地保留完整原文。</p>
              <CopyList {...copies} />
              <details className="draft-originals">
                <summary>查看全部原文</summary>
                <OriginalList entries={entries} />
              </details>
            </div>
          </div>
        </Modal>
      )}
    </main>
  )
}
