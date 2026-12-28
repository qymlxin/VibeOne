import { useRef, useState, useEffect } from 'react'
import { ArrowRight, Download, Plug, ShieldCheck } from 'lucide-react'
import type { AuditBatch } from '../../../packages/contracts/audit.ts'
import './audit-panel.css'

const clock = (at: string) => at.replace('T', ' ').slice(0, 19)
export function AuditPanel({
  project,
  load,
  collect,
}: {
  project: string
  load: (params: URLSearchParams) => Promise<AuditBatch>
  collect: () => void
}) {
  const [mode, choose] = useState<'recent' | 'forward'>('recent')
  const [sequence, set] = useState('0')
  const [data, publish] = useState<AuditBatch>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [saved, mark] = useState(false)
  const [retry, attempt] = useState<URLSearchParams>()
  const epoch = useRef(0)
  useEffect(
    () => () => {
      epoch.current++
    },
    [],
  )
  const invalid =
    mode === 'forward' &&
    (!/^(0|[1-9]\d{0,15})$/.test(sequence) || !Number.isSafeInteger(Number(sequence)))
  function reset() {
    epoch.current++
    wait(false)
    fail('')
    publish(undefined)
    mark(false)
    attempt(undefined)
  }
  async function read(params: URLSearchParams) {
    reset()
    const request = epoch.current
    wait(true)
    try {
      const result = await load(params)
      if (request !== epoch.current) return
      if (result.project !== project) throw Error('请重新核对项目。')
      publish(result)
    } catch (e) {
      if (request !== epoch.current) return
      fail(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : '暂时无法读取审计记录，请检查网络。',
      )
      attempt(params)
    } finally {
      if (request === epoch.current) wait(false)
    }
  }
  const records = data?.events ?? []
  const first = records.at(0),
    last = records.at(-1)
  function download() {
    if (!first || !last) return
    const text = records.map((row) => JSON.stringify(row)).join('\n') + '\n'
    const url = URL.createObjectURL(
      new Blob([text], { type: 'application/x-ndjson;charset=utf-8' }),
    )
    const link = document.createElement('a')
    link.href = url
    link.download = project + '-audit-' + first.data.sequence + '-' + last.data.sequence + '.jsonl'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    mark(true)
  }
  return (
    <section className="audit-panel" aria-label="审计导出">
      <div className="audit-caption">
        <h2>
          <ShieldCheck size={17} />
          导出范围 · {project}
        </h2>
        <button className="link" onClick={collect}>
          <Plug size={14} />
          接入日志采集
        </button>
      </div>
      <p>独立于下方搜索。每批最多 500 条，仅包含事件和关联编号，不含姓名、正文和备注。</p>
      <form
        className="audit-choose"
        onSubmit={(e) => {
          e.preventDefault()
          if (!invalid && !busy)
            void read(new URLSearchParams(mode === 'recent' ? { tail: '1' } : { after: sequence }))
        }}
      >
        <select
          aria-label="导出范围"
          value={mode}
          onChange={(e) => {
            reset()
            choose(e.target.value === 'recent' ? 'recent' : 'forward')
          }}
        >
          <option value="recent">最近 500 条</option>
          <option value="forward">从序号之后开始</option>
        </select>
        {mode === 'forward' && (
          <label>
            上次序号
            <input
              aria-invalid={invalid}
              inputMode="numeric"
              autoComplete="off"
              value={sequence}
              onChange={(e) => {
                reset()
                set(e.target.value.trim())
              }}
            />
          </label>
        )}
        <button className="outline small" disabled={busy || invalid}>
          {busy ? '核对中…' : '核对范围'}
        </button>
      </form>
      {mode === 'forward' && (
        <p className="audit-hint">
          {invalid
            ? '请输入 0 或有效的正整数。'
            : '填写本项目的审计序号，填 0 从第一条开始。序号可以不连续。'}
        </p>
      )}
      {error && (
        <div role="alert">
          {error}{' '}
          {retry && (
            <button className="link" onClick={() => void read(retry)}>
              重试
            </button>
          )}
        </div>
      )}
      <div role="status" aria-live="polite" aria-atomic>
        {data && !first && <p>当前范围内没有记录。</p>}
        {data && first && last && (
          <>
            <div className="audit-interval">
              <div>
                <b>{records.length} 条</b>　#{first.data.sequence} – #{last.data.sequence}
              </div>
              <span>固定终点 #{data.end}</span>
            </div>
            <p>
              <span className="audit-time">{clock(first.time)}</span> 至{' '}
              <span className="audit-time">{clock(last.time)} UTC</span>
            </p>
            <ul>
              {records.slice(0, 2).map((row) => (
                <li key={row.id}>
                  <span>#{row.data.sequence}</span>
                  <code>{row.type.slice('io.vibeone.'.length)}</code>
                  <span>{row.subject}</span>
                </li>
              ))}
            </ul>
            {data.prior && <p>还有更早的记录。可切换为按序号分批读取。</p>}
            {saved && <p>已请求下载本批文件。请核对本地保存结果。</p>}
          </>
        )}
      </div>
      {data && first && last && (
        <div className="audit-commands">
          <button className="primary small" onClick={download}>
            <Download size={14} />
            下载本批 JSONL
          </button>
          {data.more && (
            <button
              className="outline small"
              onClick={() => {
                set(String(last.data.sequence))
                void read(new URLSearchParams({ after: data.cursor, through: data.through }))
              }}
            >
              下一批
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}
    </section>
  )
}
