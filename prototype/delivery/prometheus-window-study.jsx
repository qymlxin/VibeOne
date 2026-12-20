import { useState } from 'react'
import { Activity, LoaderCircle } from 'lucide-react'
import './node-capacity-study.css'

const show = ['checkWindow', 'yes']
export const promFields = [
  {
    id: 'url',
    title: '服务地址',
    placeholder: 'https://metrics.example',
    hint: '使用 HTTPS 或本机回环地址，不含凭据、查询参数和片段。',
  },
  { id: 'auth', title: '使用独立的 Bearer 令牌', type: 'check', initial: 'yes' },
  {
    id: 'checkWindow',
    title: '连续窗口验收',
    type: 'check',
    initial: 'no',
    hint: '要求每个样本达标，部署后须完整观察一个窗口。',
  },
  {
    id: 'query',
    title: '查询表达式',
    type: 'memo',
    when: ['checkWindow', 'no'],
    placeholder: 'min(up{job="orders"})',
  },
  {
    id: 'metric',
    title: '指标名称',
    when: show,
    placeholder: 'up',
    hint: '填写单个指标名。复杂计算请先配置 Prometheus 记录规则。',
  },
  {
    id: 'seriesLabels',
    title: '精确标签',
    type: 'memo',
    when: show,
    placeholder: 'job=orders\nenvironment=live',
    hint: '每行一个名称=值，最多 8 行。请勿填写密钥。',
  },
  {
    id: 'windowSeconds',
    title: '观察窗口（秒）',
    type: 'number',
    initial: '300',
    when: show,
    hint: '15 至 3600 秒。',
  },
  {
    id: 'maxGapSeconds',
    title: '最大采样间隔（秒）',
    type: 'number',
    initial: '45',
    when: show,
    hint: '3 至 300 秒，最多为窗口的三分之一。应略大于抓取周期。',
  },
  {
    id: 'expectedSeries',
    title: '预期序列数',
    type: 'number',
    initial: '1',
    when: show,
    hint: '1 至 32 条。缺失或新增序列都需要核对。',
  },
  {
    id: 'operator',
    title: '通过条件',
    type: 'select',
    initial: 'gte',
    options: [
      ['gte', '大于或等于'],
      ['lte', '小于或等于'],
    ],
  },
  { id: 'threshold', title: '阈值', type: 'number', initial: '1' },
]

export function promInput(values) {
  const { query, metric, seriesLabels, windowSeconds, maxGapSeconds, expectedSeries, ...rest } =
    values
  if (values.checkWindow === 'no') return { ...rest, query }
  if (!/^[a-zA-Z_:][a-zA-Z0-9_:]{0,126}$/.test(metric))
    throw Error('请核对「指标名称」。填写单个指标名，不含表达式或时间范围。')
  const rows = seriesLabels.split('\n')
  if (
    rows.length > 8 ||
    rows.some((x) => !/^[A-Za-z_]\w*=.+$/.test(x)) ||
    new Set(rows.map((x) => x.split('=')[0])).size !== rows.length
  )
    throw Error('请核对「精确标签」。每行一个名称=值，名称不能重复。')
  const [seconds, gap, series] = [windowSeconds, maxGapSeconds, expectedSeries].map(Number)
  if (seconds < 15 || seconds > 3600) throw Error('观察窗口须为 15 至 3600 秒。')
  if (gap < 3 || gap > 300 || gap * 3 > seconds)
    throw Error('最大采样间隔须为 3 至 300 秒，且不超过窗口的三分之一。')
  if (series < 1 || series > 32) throw Error('预期序列数须为 1 至 32。')
  if (series * Math.ceil(seconds / gap) > 16384)
    throw Error('最少样本数超过 16,384，请缩短观察窗口或减少序列。')
  return { ...rest, metric, seriesLabels, windowSeconds, maxGapSeconds, expectedSeries }
}

const success = '连续 300 秒 · 2 条序列 · 42 个样本 · 最低值 1\u00a0≥\u00a01'
const states = [
  ['未知', 'warn', '采样间隔超过 45 秒，请核查抓取或记录规则。'],
  ['异常', 'bad', '连续 300 秒 · 2 条序列 · 42 个样本 · 最低值 0\u00a0<\u00a01'],
  ['健康', 'good', success],
  ['已过期', 'warn', success + '。上次检查已过期，请重新检查。'],
  ['健康', 'good', success],
]
export function WindowStudy() {
  const [dark, theme] = useState(false)
  const [busy, wait] = useState(false)
  const [step, set] = useState(-1)
  const [state, tone, summary] = states[step] ?? ['未检查', '']
  async function sample() {
    if (busy) return
    wait(true)
    await new Promise((resolve) => setTimeout(resolve, 360))
    set((step + 1) % states.length)
    wait(false)
  }
  return (
    <main className="node-sample">
      <header className="section-title">
        <h1>上线观察</h1>
        <button
          className="outline"
          onClick={() => {
            document.documentElement.dataset.theme = dark ? 'light' : 'dark'
            theme(!dark)
          }}
        >
          切换主题
        </button>
      </header>
      {step < 4 ? (
        <div className="connection-warning">
          <strong>交付前还需处理</strong>
          <p>订单可用性 · 需完整观察 300 秒，最早于 2026-12-19 11:05:01 UTC 复查。</p>
        </div>
      ) : (
        <p>当前观察项通过，未发现关联的未解决事件。</p>
      )}
      <section className="record asset">
        <div className="clusters">
          <Activity size={16} />
          <strong>订单可用性</strong>
          <span className={'badge ' + tone}>{state}</span>
          <span className="grow" />
          {summary && <time>刚刚 · 83 ms</time>}
        </div>
        <div className="clusters muted">
          <span>Prometheus · 连续 300 秒</span>
          <span>live</span>
          <span>平台组</span>
          <code>orders-up</code>
        </div>
        <div role="status">{summary && <p>{summary}</p>}</div>
        <div className="clusters row-controls">
          <button className="outline small" onClick={sample} disabled={busy}>
            {busy && <LoaderCircle size={14} className="spin" />}
            {busy ? '正在检查' : '立即检查'}
          </button>
        </div>
      </section>

      <div className="actions" style={{ marginTop: 16 }}>
        <button className="outline">申请回滚</button>
        <button className="primary" disabled={step < 4 || busy}>
          确认交付
        </button>
      </div>
    </main>
  )
}
