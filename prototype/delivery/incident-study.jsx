import { useState, useRef } from 'react'
import {
  IncidentEntry,
  IncidentPanel,
  caseFilters,
  caseTitles,
} from '../../apps/web/src/incident-view.tsx'
import { IncidentFields } from '../../apps/web/src/incident-fields.tsx'
import {
  AnalysisState,
  AnalysisEvidence,
  analysisPrompt,
  AnalysisEntry,
  AnalysisPreview,
} from '../../apps/web/src/incident-analysis.tsx'
import { incidentSummary } from '../../packages/contracts/incident-review.ts'
import { useFormFocus } from '../../apps/web/src/form-focus.ts'
import '../../apps/web/src/form-frame.css'
import './incident-study.css'
const ops = { id: 'lin', name: '林可', roles: ['operator'] },
  next = { id: 'wan', name: '万翔', roles: ['operator'] },
  dev = { id: 'liu', name: '刘岩', roles: ['developer'] },
  reader = { id: 'yu', name: '于宁', roles: ['viewer'] }
const staff = [ops, next, dev, reader],
  at = (m) => '2026-12-11T04:' + m + ':00.000Z'
const lead = { id: ops.id, name: ops.name }
const assignments = { owner: dev, due: '2026-11-28' }
const update = {
  kind: 'mitigation',
  actor: ops,
  at: at('18'),
  note: '临时限制单次导出行数，观察数据库连接池。',
}
const finding = {
  revision: 1,
  at: at('42'),
  actor: next,
  impact: '批量退款导出请求等待，影响五家门店。',
  causeStatus: 'confirmed',
  cause: '大单同步查询占满连接池，队列出现积压。',
  recovery: '限流后连接数连续 15 分钟稳定，重试订单下载成功。',
  added: ['A-1'],
}
function sample(mode) {
  const state = ['active', 'open', 'lost', 'busy', 'conflict', 'empty'].includes(mode)
    ? mode === 'open'
      ? 'open'
      : 'acknowledged'
    : 'resolved'
  const done = state === 'resolved'
  const reviewed = done && mode !== 'new'
  const updates =
    state === 'open' || mode === 'empty'
      ? []
      : [
          update,
          {
            kind: 'handover',
            actor: lead,
            at: at('21'),
            to: next,
            note: '已完成限流，下一班验证订单下载与数据库负载。',
          },
        ]
  const incident = {
    id: 'evt',
    version: 8,
    origin: 'monitor',
    severity: 'critical',
    title: '退款明细导出延迟超过 30 秒',
    createdAt: at('10'),
    status: state,
    requirement: 'VO-128',
    logCount: updates.length,
    ...(state !== 'open' ? { acknowledgedAt: at('12'), acknowledgedBy: lead } : {}),
    ...(updates.length ? { coordinator: next } : {}),
    ...(done
      ? { resolvedAt: at('34'), resolvedBy: { name: '定时巡检' }, resolution: '连续三次检查正常' }
      : {}),
    ...(reviewed
      ? { review: { revision: 2, actions: 1, pending: 1, due: assignments.due, owners: [dev.id] } }
      : {}),
  }
  const reviews = reviewed
    ? [finding, { ...finding, revision: 2, at: at('57'), reason: '补充恢复观察结果', added: [] }]
    : []
  const actions = reviewed
    ? [
        {
          ...assignments,
          id: 'A-1',
          title: mode === 'long' ? '分页限制'.repeat(40) : '分页读取退款数据，验证峰值数据库负载',
          initial: assignments,
          status: 'open',
          history: [
            { kind: 'report', note: '已补充万行导出测试，等待复验。', at: at('59'), actor: dev },
          ],
        },
      ]
    : []
  return { incident, updates, reviews, actions }
}
export function IncidentStudy({ Modal }) {
  const [mode, set] = useState('active'),
    [visible, show] = useState(false),
    [intent, edit] = useState(),
    [scope, filter] = useState('all'),
    [error, tell] = useState(''),
    [result, accept] = useState('')
  const fields = useFormFocus(error)
  const origin = useRef(null)
  const snapshot = sample(mode),
    i = snapshot.incident
  const me = mode === 'reader' ? reader : mode === 'owner' ? dev : ops
  const close = () => {
    show(false)
    edit()
    tell('')
  }
  function open(intent) {
    tell('')
    edit(intent)
    requestAnimationFrame(() => {
      const el = fields.current
      if (el) {
        el.scrollTop = 0
        el.querySelector('textarea,input,select')?.focus()
      }
    })
  }
  const busy = intent && mode === 'busy'
  const applicable =
    scope === 'all' ||
    (scope === 'mine' && me.id === i.coordinator?.id) ||
    (scope === 'active' && i.status !== 'resolved') ||
    (scope === 'resolved' && i.status === 'resolved') ||
    (scope === 'corrective' && i.review) ||
    (scope === 'awaitingReview' && i.status === 'resolved' && !i.review)
  return (
    <main className="case-study" style={{ maxWidth: 1060, margin: 'auto', padding: 14 }}>
      <div className="row">
        <select
          className="source-select"
          aria-label="模拟状态"
          value={mode}
          onChange={(e) => {
            set(e.target.value)
            filter('all')
            accept('')
          }}
        >
          {Object.entries({
            active: '处置中',
            open: '未认领',
            empty: '无记录',
            new: '待复盘',
            actions: '已复盘',
            reader: '只读',
            owner: '整改负责人',
            long: '长标题',
            obsolete: '执行版本已变化',
            ineligible: '暂不可分析',
            loading: '读取中',
            error: '读取失败',
            busy: '提交中',
            lost: '连接中断',
            conflict: '已过期',
          }).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button
          className="outline"
          onClick={() => {
            const html = document.documentElement
            html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark'
          }}
        >
          切换主题
        </button>
      </div>
      <h1>运维事件</h1>
      <div className="case-toolbar">
        <div className="filters">
          {Object.entries(caseFilters).map(([k, v]) => (
            <button
              key={k}
              aria-pressed={scope === k}
              className={scope === k ? 'selected' : ''}
              onClick={() => filter(k)}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {applicable ? (
        <section className="record">
          <div className="clusters">
            <span className="badge bad">严重</span>
            <strong>{i.title}</strong>
            <span className="grow" />
            <span className="badge">{i.status === 'resolved' ? '已解决' : '未解决'}</span>
          </div>
          <p>定时巡检 · 订单导出 · VO-128</p>
          <div className="clusters">
            <IncidentEntry
              i={i}
              open={() => {
                origin.current = document.activeElement
                show(true)
              }}
            />
          </div>
        </section>
      ) : (
        <p>没有匹配的事件</p>
      )}
      <div role="status">{result}</div>
      {visible && (
        <Modal
          wide
          busy={busy}
          title={
            intent
              ? intent.kind === 'analysis'
                ? 'SRE 只读分析'
                : caseTitles[intent.kind]
              : '处置与复盘'
          }
          close={close}
        >
          {mode === 'loading' ? (
            <p role="status">正在读取处置记录…</p>
          ) : mode === 'error' ? (
            <>
              <p role="alert">无法读取处置记录</p>
              <button className="outline" onClick={() => set('actions')}>
                重试
              </button>
            </>
          ) : (
            <form
              className="form-frame"
              onClick={(e) => {
                if (!intent && e.target.closest('button')) e.preventDefault()
              }}
              onSubmit={(e) => {
                e.preventDefault()
                if (mode === 'lost') return tell('连接中断，请重试')
                if (mode === 'conflict') return tell('事件已更新，请返回并重新打开')
                accept('已保存 · ' + intent.kind)
                close()
              }}
            >
              <div className="form-fields" ref={fields}>
                {intent ? (
                  <fieldset disabled={busy}>
                    {intent.kind === 'analysis' ? (
                      <>
                        <p>VO-128 · 退款明细导出 · 需求版本 12</p>
                        <AnalysisPreview summary={incidentSummary(i)} version={i.version} />
                        <label>
                          执行引擎
                          <select>
                            <option>Codex</option>
                            <option>Claude Code</option>
                          </select>
                        </label>
                        <label>
                          补充指令
                          <textarea rows={5} defaultValue={analysisPrompt} />
                        </label>
                        <p>此分析可能产生服务费用。</p>
                      </>
                    ) : (
                      <IncidentFields snapshot={snapshot} staff={staff} intent={intent} />
                    )}
                  </fieldset>
                ) : (
                  <IncidentPanel
                    snapshot={snapshot}
                    staff={staff}
                    me={me}
                    edit={open}
                    ai={
                      mode === 'ineligible' ? (
                        <AnalysisState reason="该需求当前阶段不支持 SRE 分析。" />
                      ) : mode === 'obsolete' ? (
                        <AnalysisEvidence
                          summary={incidentSummary(i)}
                          version={7}
                          stale
                          visit={() => close()}
                        />
                      ) : (
                        <AnalysisEntry open={() => open({ kind: 'analysis' })} />
                      )
                    }
                  />
                )}
                {error && (
                  <p className="error" tabIndex={-1} role="alert" data-submit-error>
                    {error}
                  </p>
                )}
              </div>
              {intent && (
                <footer className="actions">
                  <button className="outline" type="button" disabled={busy} onClick={() => open()}>
                    返回
                  </button>
                  <span className="grow" />
                  <button
                    disabled={busy || Boolean(error && mode === 'conflict')}
                    className="primary"
                    type="submit"
                  >
                    {intent.kind === 'analysis'
                      ? '加入队列'
                      : intent.kind === 'follow'
                        ? '放入收件箱'
                        : caseTitles[intent.kind]}
                  </button>
                </footer>
              )}
            </form>
          )}
        </Modal>
      )}
    </main>
  )
}
