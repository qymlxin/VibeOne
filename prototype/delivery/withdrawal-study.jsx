import { useRef, useState } from 'react'
import { stagesText } from '../../apps/web/src/labels.ts'
import {
  WithdrawAction,
  WithdrawnStatus,
  WithdrawalDialog,
  WithdrawalNotice,
  withdrawalResult,
  workFilters,
} from '../../apps/web/src/withdrawal-view.tsx'
import '../../apps/web/src/form-frame.css'
import { FeedbackView } from '../../apps/web/src/feedback-view.tsx'

const seed = {
  id: 'VO-127',
  version: 12,
  title: '结算单明细按门店导出',
  stage: 'development',
  pending: 2,
  recheck: true,
  iteration: { id: 'P-3', name: '对账优化 · 二期', version: 3 },
}
const old = {
  actor: { name: '林知夏', id: 'lin' },
  at: '2026-12-09T04:05:00.000Z',
  reason: '接口规范已调整，重新确认业务范围后再排期。',
  iteration: seed.iteration,
}
export function WithdrawalStudy({ Modal }) {
  const [mode, switchMode] = useState('normal')
  const [record, apply] = useState()
  const [q, search] = useState('')
  const [filter, scope] = useState('active')
  const [visible, open] = useState(false)
  const [receipts, showReceipts] = useState(false)
  const [message, tell] = useState('')
  const [dark, theme] = useState(false)
  const lost = useRef('')
  function reset(value) {
    switchMode(value)
    search('')
    const show = value === 'history' || value === 'long' || value === 'reader'
    apply(
      show
        ? value === 'long'
          ? {
              ...old,
              reason: 'Q'.repeat(480),
              actor: { ...old.actor, name: 'K'.repeat(64) },
              iteration: { ...old.iteration, name: 'G'.repeat(78) },
            }
          : old
        : undefined,
    )
    scope(show ? 'withdrawn' : 'active')
    tell('')
    lost.current = ''
  }
  const lock = ['release', 'run', 'feedback', 'dispatch'].includes(mode) ? mode : undefined
  const edit = mode !== 'viewer' && mode !== 'reader'
  const target = {
    ...seed,
    stage: mode === 'release' ? 'release' : mode === 'dispatch' ? 'observation' : seed.stage,
    iteration: record || mode === 'unscheduled' ? undefined : seed.iteration,
    withdrawal: record,
  }
  async function save(input, key) {
    if (mode === 'slow') await new Promise((done) => setTimeout(done, 600))
    if (mode === 'conflict') throw Error('迭代范围已变化，请重新核对。')
    if (mode === 'lost' || mode === 'superseded') {
      if (!lost.current) {
        lost.current = key
        throw new TypeError('network')
      }
      if (lost.current !== key) throw Error('请求编号已变化')
      if (mode === 'superseded') {
        apply(undefined)
        const result = withdrawalResult({ ...seed, version: input.version + 2 }, input.version + 1)
        scope(result.scope)
        tell(result.message)
        open(false)
        return
      }
    }
    apply(
      input.type === 'requirement.withdraw'
        ? { ...old, iteration: target.iteration, reason: input.reason }
        : undefined,
    )
    scope(input.type === 'requirement.withdraw' ? 'withdrawn' : 'active')
    tell(JSON.stringify(input))
    open(false)
  }
  const show =
    (filter === 'all' ||
      filter === 'following' ||
      (record ? filter === 'withdrawn' : filter === 'active' || filter === 'mine')) &&
    (seed.id + ' ' + seed.title).toLowerCase().includes(q.trim().toLowerCase())
  return (
    <main
      style={{ maxWidth: 1120, margin: 'auto', padding: '12px 15px', overflowWrap: 'anywhere' }}
    >
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <select
          className="source-select"
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => reset(e.target.value)}
        >
          {Object.entries({
            normal: '已排期',
            loading: '加载中',
            error: '读取错误',
            unscheduled: '未排期',
            history: '已撤回',
            viewer: '只读',
            reader: '只读历史',
            release: '待发布',
            dispatch: '已下发',
            feedback: '反馈待核对',
            run: '运行中',
            stale: '过期',
            conflict: '冲突',
            lost: '连接中断',
            superseded: '重试前已恢复',
            slow: '提交中',
            long: '长记录',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button
          className="link"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'start' }}>
        <section className="queue" style={{ maxWidth: '100%', height: 'auto' }}>
          <div className="queue-head">
            <h2>需求池</h2>
            <div className="search">
              <input
                value={q}
                placeholder="搜索标题或编号"
                aria-label="搜索标题或编号"
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <div className="rw-filter">
              <div className="filters">
                {Object.entries(workFilters).map(([key, text]) => (
                  <button
                    type="button"
                    aria-pressed={key === filter}
                    className={key === filter ? 'selected' : ''}
                    onClick={() => scope(key)}
                    key={key}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {mode === 'loading' ? (
            <p role="status">正在加载…</p>
          ) : mode === 'error' ? (
            <button onClick={() => reset('normal')}>重试</button>
          ) : show ? (
            <button className="item chosen" onClick={() => tell(seed.id)}>
              <div>
                <code>{seed.id}</code>
              </div>
              <strong>{seed.title}</strong>
              <div>{record ? <WithdrawnStatus /> : stagesText[target.stage]}</div>
            </button>
          ) : (
            <p className="note">
              {q ? '没有匹配的需求' : filter === 'withdrawn' ? '暂无已撤回的需求' : '暂无在途需求'}
            </p>
          )}
        </section>
        <article style={{ flex: '1 1 490px', minWidth: 0 }}>
          {show && mode !== 'loading' && mode !== 'error' && (
            <>
              <h1>{target.title}</h1>
              {record && (
                <>
                  <WithdrawnStatus />
                  <WithdrawalNotice
                    stage={target.stage}
                    record={record}
                    restore={edit ? () => open(true) : undefined}
                    visit={(id) => tell(id)}
                  />
                </>
              )}
              <h3>需求说明</h3>
              <p className="text">按门店筛选结算记录，核对脱敏结果。</p>
              <aside style={{ maxWidth: 275 }}>
                {record && edit && (
                  <div className="section-title">
                    <h4>需求来源</h4>
                    <button type="button" className="link" onClick={() => showReceipts(true)}>
                      回告记录
                    </button>
                  </div>
                )}
                <h4>最新动态</h4>
                <span className="muted">{record ? '林知夏 撤回需求' : '陆扬 提交方案'}</span>
                {!record && edit && (
                  <WithdrawAction lock={lock} open={() => open(true)} visit={tell} />
                )}
              </aside>
            </>
          )}
          <p role="status" className="rw-message">
            {message}
          </p>
        </article>
      </div>
      {receipts && (
        <FeedbackView
          Modal={Modal}
          close={() => showReceipts(false)}
          historyOnly
          load={async () => ({
            targets: [],
            history: [
              {
                id: 'history',
                version: 1,
                title: '进度回告',
                state: 'accepted',
                at: '2026-12-08T02:12:00.000Z',
                actor: '林知夏',
                attempts: 1,
                target: '订单服务 · 工单 #239',
              },
            ],
          })}
          act={async () => {
            throw Error('回告记录只读')
          }}
        />
      )}
      {visible && (
        <WithdrawalDialog
          Modal={Modal}
          target={target}
          project="星云商城 · VO"
          stale={mode === 'stale'}
          save={save}
          close={() => open(false)}
          reload={() => {
            open(false)
            reset('normal')
          }}
        />
      )}
    </main>
  )
}
