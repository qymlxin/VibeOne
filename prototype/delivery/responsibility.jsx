import { useState } from 'react'
import { Sun, Moon, CircleAlert } from 'lucide-react'
import './responsibility.css'

export function ResponsibilityStudy({ incident = false }) {
  const [dark, theme] = useState(false)
  const [mode, set] = useState(incident ? 'open' : 'author')
  const [outcome, choose] = useState('return')
  const active = mode !== 'recovered' && mode !== 'legacy'
  const manual = mode.startsWith('manual')
  const independent = mode === 'reviewer'
  const entries = incident
    ? [
        ['open', '上游告警'],
        ['recovered', '上游恢复'],
        ['manual', '手动上报'],
        ['legacy', '历史记录'],
      ]
    : [
        ['author', '方案作者'],
        ['finisher', '任务完成人'],
        ['reviewer', '独立评审'],
        ['none', '无人可选'],
      ]
  return (
    <main className="group-study">
      <div className="section-title">
        <h1>{incident ? '运维事件' : '评审权限'}</h1>
        <button
          className="icon"
          aria-label="切换主题"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
      <div className="filters">
        {entries.map(([k, v]) => (
          <button
            key={k}
            className={mode === k ? 'selected' : ''}
            onClick={() => {
              set(k)
              choose(k === 'reviewer' ? 'approve' : 'return')
            }}
          >
            {v}
          </button>
        ))}
      </div>
      {incident ? (
        <section className="account-study">
          <strong>
            <CircleAlert size={16} /> 订单网关超时率上升
          </strong>
          <p>
            {manual ? '手动上报' : 'Alertmanager'} ·{' '}
            {active ? (mode.endsWith('claimed') ? '已认领' : '待处理') : '已解决'}
          </p>
          <p>请核查超时请求与回退策略。</p>
          {(mode.endsWith('claimed') || mode === 'recovered') && (
            <p role="status">陈澄 认领 · 12 月 19 日 14:06</p>
          )}
          {!manual && active && (
            <p className="cue">等待 Alertmanager 确认恢复。请确保已开启 send_resolved。</p>
          )}
          {mode === 'recovered' && <p>Alertmanager 解决 · 12 月 19 日 14:08</p>}
          {!active && <p>解决记录 · 上游报告恢复</p>}
          {active && !mode.endsWith('claimed') && (
            <button className="outline" onClick={() => set(mode + '-claimed')}>
              认领
            </button>
          )}
          {manual && (
            <button className="outline" onClick={() => set('legacy')}>
              解决
            </button>
          )}
        </section>
      ) : (
        <section className="account-study">
          <h2>{mode === 'finisher' ? '代码评审' : '方案评审'} · VO-126</h2>
          <strong>按筛选条件导出订单</strong>
          <p>方案 v2 · 3 项任务 · 夏夜 送审</p>
          {!independent && (
            <p className="cue" role="status">
              {mode === 'finisher' ? '你完成了本轮任务' : '你是本版方案作者'}，可以退回修改。
              {mode === 'none'
                ? '暂无可审批成员，请联系管理员增配独立评审人。'
                : '可由陈澄、许念通过。'}
            </p>
          )}
          <label>
            评审结论
            <select value={outcome} onChange={(e) => choose(e.target.value)}>
              <option disabled={!independent} value="approve">
                通过
              </option>
              <option value="return">退回修改</option>
            </select>
          </label>
          <label>
            评审意见
            <textarea required rows={3} placeholder="依据验收标准说明结论，列出必要的改动" />
          </label>
        </section>
      )}
    </main>
  )
}
