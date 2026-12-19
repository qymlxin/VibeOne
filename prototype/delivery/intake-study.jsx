import { useState } from 'react'
import {
  DraftTrace,
  DraftReadout,
  DraftShelf,
  OriginalList,
  ConversationBar,
} from '../../apps/web/src/draft-review.tsx'
import { ExcerptConsent, prepareCopies } from '../../apps/web/src/excerpt-view.tsx'
import './intake-study.css'
const trace = '98a0fdf2-85fc-4cdf-9591-4950fbd5c179'
const samples = [
  {
    id: 'm3',
    origin: '采购与仓库',
    channel: '钉钉',
    author: '程经理',
    when: '12:11',
    text: '账单导出应该保留退款行，退款显示为负数。',
    group: 'group-a',
  },
  {
    id: 'm2',
    origin: '采购与仓库',
    channel: '钉钉',
    author: '何钰',
    when: '11:20',
    text: '同名群消息不能合并。',
    group: 'group-b',
  },
  {
    id: 'm1',
    origin: '采购与仓库',
    channel: '钉钉',
    author: '方雪',
    when: '10:05',
    text: '每月对账想直接导出 CSV，门店经理只能看本店。',
    group: 'group-a',
  },
  {
    id: 'm0',
    origin: 'SHOP-424',
    channel: 'Jira',
    author: '刘泽',
    when: '昨天',
    text: '请确认金额是否需要保留到分。',
  },
]
const service = 'https://intake.team.example'
const summary = [
  {
    id: '1',
    service: '企业接口',
    at: '今天 12:15',
    count: 2,
    title: '按门店导出月度账单',
    state: 'ready',
  },
  {
    id: '2',
    service: '火山方舟',
    at: '昨天 09:32',
    count: 1,
    title: '门店改名后的历史订单',
    state: 'outdated',
  },
]
function Review({ entries, wide = false }) {
  const suggested = {
    title: summary[0].title,
    description: '帮助门店经理完成月末对账。',
    criteria: ['门店经理可导出仅含本店明细的 CSV。', '账单中的退款行显示负数。'],
    questions: ['金额是否保留到分？'],
    receipt: {
      name: '企业接口',
      actor: '沈仪',
      when: '12:15',
      references: [[1], [entries.length]],
    },
  }
  return (
    <>
      <DraftReadout draft={suggested} entries={entries} expanded={wide} />
      {!wide && (
        <label>
          需求标题
          <input defaultValue={suggested.title} />
        </label>
      )}
    </>
  )
}
export function IntakeStudy({ Modal }) {
  const [picked, select] = useState([]),
    [conversation, filter] = useState(''),
    [mode, open] = useState(),
    [rows, change] = useState(summary),
    [offset, page] = useState(0),
    [notice, inform] = useState(''),
    [loading, load] = useState(false),
    [agreed, accept] = useState(false),
    [active, edit] = useState(),
    [choices, choose] = useState(new Map()),
    [broken, fail] = useState(false),
    [changed, stale] = useState(false),
    [long, grow] = useState(false),
    [busy, wait] = useState(false),
    [dark, theme] = useState(false),
    [error, report] = useState('')
  const visible = samples.filter((e) => !conversation || e.group === conversation)
  const available = visible.filter((e) => !picked.includes(e)).reverse()
  const close = () => {
    inform('')
    open(undefined)
    edit(undefined)
    choose(new Map())
    accept(false)
    report('')
  }
  async function send() {
    wait(true)
    await new Promise((r) => setTimeout(r, 220))
    wait(false)
    if (broken) {
      fail(false)
      report('未收到有效草稿，请先查看我的草稿。')
      return
    }
    report('')
    open('draft')
    accept(false)
  }
  return (
    <main className="intake-study">
      {mode === 'history' && <div className="toast">需求已创建</div>}
      <div className="intake-test">
        <h1>收件箱</h1>
        <button
          className="outline small"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
        <button className="link" onClick={() => fail(true)}>
          模拟失败
        </button>
        <button className="link" onClick={() => stale(!changed)}>
          模拟地址变化
        </button>
        <button className="link" onClick={() => grow(!long)}>
          模拟超长
        </button>
        <button
          className="link"
          onClick={() => {
            change([
              ...Array.from({ length: 20 }, (_, i) => ({
                ...summary[0],
                id: 't-' + i,
                title: '核对记录 ' + (i + 1),
              })),
              { ...summary[1], title: '上游回执未返回', state: 'requested' },
            ])
            page(0)
            open('list')
          }}
        >
          模拟多页
        </button>
        <button className="link" onClick={() => open('trace')}>
          核对编号
        </button>
        <button className="link" onClick={() => open('history')}>
          查看建单草稿
        </button>
      </div>
      <ConversationBar
        name={conversation ? '钉钉 · 采购与仓库' : undefined}
        clear={() => filter('')}
        collect={() => select([...picked, ...available])}
        count={available.length}
        drafts={() => open('list')}
      />
      {picked.length > 0 && (
        <div className="intake-test selected">
          <button className="link" onClick={() => open('originals')}>
            已选 {picked.length} 条
          </button>
          <button className="primary small" onClick={() => open('bot')}>
            AI 整理
          </button>
        </div>
      )}
      {visible.map((m) => (
        <article key={m.id}>
          <input
            type="checkbox"
            aria-label={'选择 ' + m.author}
            checked={picked.includes(m)}
            onChange={() =>
              select(picked.includes(m) ? picked.filter((p) => p !== m) : [...picked, m])
            }
          />
          <div>
            <b>
              {m.channel} · {m.author}
            </b>{' '}
            <small>
              {m.origin} · {m.when}
            </small>
            <p>{m.text}</p>
            {m.group && !conversation && (
              <button className="link" onClick={() => filter(m.group)}>
                同会话
              </button>
            )}
          </div>
        </article>
      ))}
      {mode === 'trace' && (
        <Modal title="我的草稿" close={close}>
          <ul className="draft-shelf">
            <li>
              <div>
                <strong>整理请求</strong>
                <small>企业接口 · 2 条 · 今天 12:15</small>
                <DraftTrace request={trace} />
              </div>
              <div className="draft-actions">
                <span>待核实</span>
                <button className="link" onClick={close}>
                  关闭记录
                </button>
              </div>
            </li>
          </ul>
          <div className="draft-readout">
            <div className="draft-body">
              <small>企业接口 · 沈仪 · 今天 12:15</small>
              <DraftTrace request={trace} />
              <strong>按门店导出月度账单</strong>
            </div>
          </div>
        </Modal>
      )}
      {mode === 'originals' && (
        <Modal title={'已选消息 · ' + picked.length} close={close}>
          <OriginalList
            entries={picked}
            remove={(id) => {
              if (picked.length === 1) close()
              select(picked.filter((p) => p.id !== id))
            }}
          />
        </Modal>
      )}
      {mode === 'bot' && (
        <Modal title="核对发送内容" close={close}>
          <form
            className="form-frame"
            onSubmit={(e) => {
              e.preventDefault()
              void send()
            }}
          >
            <div className="form-fields">
              <fieldset disabled={busy}>
                <ExcerptConsent
                  service={service}
                  copies={{
                    ...prepareCopies(
                      picked.map((e) => ({ ...e, version: 1 })),
                      choices,
                    ),
                    invalid: long,
                  }}
                  changed={changed}
                  checked={agreed}
                  accept={accept}
                  editor={{
                    active,
                    change: (i) => {
                      accept(false)
                      edit(i)
                    },
                    revise: (key, ranges) => choose(new Map(choices).set(key, ranges)),
                    locked: !!error,
                  }}
                />
              </fieldset>
              {error && <p role="alert">{error}</p>}
            </div>
            <footer className="actions">
              <button type="button" onClick={close} className="outline">
                取消
              </button>
              <button
                type="submit"
                className="primary"
                disabled={!agreed || long || changed || busy || !!error}
              >
                {busy ? '正在整理' : '发送至企业接口'}
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {(mode === 'draft' || mode === 'history') && (
        <Modal title={mode === 'draft' ? '从收件创建需求' : '建单时的整理草稿'} close={close}>
          <Review
            entries={mode === 'draft' ? picked : [samples[2], samples[0]]}
            wide={mode === 'history'}
          />
        </Modal>
      )}
      {mode === 'list' && (
        <Modal title="我的草稿" close={close}>
          {broken ? (
            <>
              <p role="alert">加载失败</p>
              <button
                className="outline"
                onClick={() => {
                  fail(false)
                  load(true)
                  setTimeout(() => load(false), 220)
                }}
              >
                重新加载
              </button>
            </>
          ) : loading ? (
            <p role="status">正在加载…</p>
          ) : (
            <>
              {notice && <p role="status">{notice}</p>}
              <DraftShelf
                rows={rows.slice(offset, offset + 20)}
                disabled={false}
                select={() => {
                  select([samples[2], samples[0]])
                  open('draft')
                }}
                drop={(row) => {
                  change(rows.filter((r) => r.id !== row.id))
                  inform('草稿已丢弃，原始收件已保留')
                }}
              />
              {rows.length > 20 && (
                <div className="actions">
                  <button
                    type="button"
                    className="outline small"
                    disabled={!offset}
                    onClick={() => page(0)}
                  >
                    上一页
                  </button>
                  <small>
                    {offset + 1}–{Math.min(offset + 20, rows.length)} / {rows.length}
                  </small>
                  <button
                    type="button"
                    className="outline small"
                    disabled={!!offset}
                    onClick={() => page(20)}
                  >
                    下一页
                  </button>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
    </main>
  )
}
