import { useState } from 'react'
import { Activity, History, LoaderCircle } from 'lucide-react'
import './node-capacity-study.css'

const thresholds = [
  ['minMemoryPercent', '最低可用内存（%）', '5'],
  ['minSpacePercent', '最低可用磁盘空间（%）', '10'],
  ['minInodesPercent', '最低空闲 inode（%）', '10'],
]
export const nodeFields = [
  {
    id: 'url',
    title: '指标地址',
    placeholder: 'https://node.example/metrics',
    hint: '使用 HTTPS 或本机回环地址，不含凭据、查询参数和片段。',
  },
  {
    id: 'checkMount',
    type: 'check',
    title: '同时检查一个可写挂载点',
    initial: 'no',
    hint: '默认仅检查可用内存是否达到 5%。启用后，三个下限均填 1 至 100 的整数。',
  },
  {
    id: 'mountpoint',
    title: '挂载点',
    placeholder: '/var/lib/docker',
    limit: 256,
    when: ['checkMount', 'yes'],
    hint: '填写主机已挂载的绝对路径，如 / 或 /data。只匹配该挂载点。',
  },
  ...thresholds.map(([id, title, initial]) => ({
    id,
    title,
    initial,
    type: 'number',
    limit: 3,
    when: ['checkMount', 'yes'],
    ...(id === 'minInodesPercent'
      ? { hint: 'inode 用尽时，即使磁盘还有空间也无法创建文件。' }
      : {}),
  })),
  { id: 'auth', type: 'check', title: '使用独立的 Bearer 令牌', initial: 'yes' },
]
export function nodeInput(values) {
  const { mountpoint, minMemoryPercent, minSpacePercent, minInodesPercent, ...rest } = values
  if (values.checkMount !== 'yes') return rest
  if (
    mountpoint !== '/' &&
    (!mountpoint.startsWith('/') ||
      mountpoint
        .slice(1)
        .split('/')
        .some((p) => !/^[-\p{L}\p{N}\p{M}._+]+$/u.test(p) || p === '.' || p === '..'))
  )
    throw Error('请核对「挂载点」。填写 / 或单个绝对路径，不能包含通配符、空格或相对路径段。')
  for (const [name, title] of thresholds)
    if (!/^(?:[1-9]\d?|100)$/.test(values[name]))
      throw Error('请核对「' + title + '」。填写 1 至 100 的整数。')
  return values
}

const healthy =
  '可用内存 38.42%\u00a0≥\u00a05% · 可用磁盘 25.90%\u00a0≥\u00a010% · 空闲 inode 78.12%\u00a0≥\u00a010% · 可写'
const samples = [
  ['未知', 'warn', '文件系统采集失败，请核查 Node Exporter。'],
  [
    '异常',
    'bad',
    '可用内存 38.42%\u00a0≥\u00a05% · 可用磁盘 9.99%\u00a0<\u00a010% · 空闲 inode 6.23%\u00a0<\u00a010% · 可写',
  ],
  ['异常', 'bad', '挂载点只读，请核查文件系统和挂载策略。'],
  ['健康', 'good', healthy],
  ['已过期', 'warn', healthy + '。上次检查已过期，请重新检查。'],
]
export function CapacityStudy({ Modal }) {
  const [dark, theme] = useState(false)
  const [pending, wait] = useState(false)
  const [history, set] = useState([])
  const [open, toggle] = useState(false)
  const [state, style, summary] = history[0] ?? ['未检查', '']
  async function probe() {
    if (pending) return
    wait(true)
    await new Promise((resolve) => setTimeout(resolve, 360))
    set([samples[history.length % samples.length], ...history])
    wait(false)
  }
  return (
    <main className="node-sample">
      <header className="section-title">
        <h1>运维资源</h1>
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
      <section className="record asset">
        <div className="clusters">
          <Activity size={16} />
          <strong>订单主机 · 数据盘</strong>
          <span className={'badge ' + style}>{state}</span>
          <span className="grow" />
          {summary && <time>{state === '已过期' ? '11 分钟前' : '刚刚'} · 87 ms</time>}
        </div>
        <div className="clusters muted">
          <span>Node Exporter · 内存和挂载点</span>
          <span>live</span>
          <span>平台组</span>
          <code>orders-volume</code>
        </div>
        <div role="status">{summary && <p>{summary}</p>}</div>
        <div className="clusters row-controls">
          <button className="outline small" disabled={pending} onClick={probe}>
            {pending && <LoaderCircle size={14} className="spin" />}
            {pending ? '正在检查' : '立即检查'}
          </button>
          <button className="outline small" onClick={() => toggle(true)}>
            <History size={14} />
            检查记录
          </button>
        </div>
      </section>
      {open && (
        <Modal title="订单主机 · 数据盘 · 检查记录" close={() => toggle(false)}>
          <div className="node-sample-log">
            {history.length === 0
              ? '还没有检查记录。'
              : history.map(([status, color, text], i) => (
                  <div key={i} className="record">
                    <span className={'badge ' + color}>{status}</span>
                    <p>{text}</p>
                  </div>
                ))}
          </div>
        </Modal>
      )}
    </main>
  )
}
