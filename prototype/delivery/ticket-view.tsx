import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  History,
  LoaderCircle,
  X,
} from 'lucide-react'
import type { Modal as Dialog } from '../../apps/web/src/ui.tsx'
import {
  example,
  template,
  fields,
  order,
  readCsv,
  infer,
  mapTickets,
  type TicketFile,
  type Mapping,
  type Parsed,
} from '../../apps/web/src/ticket-csv.ts'
import {
  historyLimit,
  type TicketPreview,
  type TicketRow,
  type TicketHistory,
  type Decision,
} from '../../packages/contracts/ticket-imports.ts'
import './ticket-view.css'

export function ImportButton({ open }: { open: () => void }) {
  return (
    <button type="button" className="outline" onClick={open}>
      <FileUp size={15} aria-hidden />
      导入工单
    </button>
  )
}
export function BatchFilter({ id, clear }: { id: string; clear: () => void }) {
  return (
    <div className="ti-batch">
      <span>
        导入批次 <code>{id}</code>
      </span>
      <button type="button" className="link" onClick={clear}>
        <X size={14} aria-hidden />
        移除批次筛选
      </button>
    </div>
  )
}
export function Provenance({ data }: { data: { batch: string; line: number; opened?: string } }) {
  return (
    <small className="ti-provenance">
      {data.opened && <>原创建时间 {data.opened} · </>}CSV 第 {data.line} 行 · 批次{' '}
      <code>{data.batch}</code>
    </small>
  )
}

type Props = {
  Modal: typeof Dialog
  project: string
  stale: boolean
  close: () => void
  showBatch: (id: string) => void
  preview: (rows: TicketRow[]) => Promise<TicketPreview>
  save: (rows: TicketRow[], token: string, key: string) => Promise<string>
  load: (offset: number) => Promise<TicketHistory>
}
type Mapped = { file: TicketFile; name: string; mapping: Mapping }
type Result = { review: TicketPreview; key: string; rows: TicketRow[] }
function download(name: string, data: string) {
  const file = new Blob([data], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(file)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}
function Pages({
  offset,
  size,
  total,
  jump,
}: {
  offset: number
  size: number
  total: number
  jump: (offset: number) => void
}) {
  if (total <= size) return null
  return (
    <div className="ti-pages">
      <button
        className="icon"
        type="button"
        disabled={!offset}
        aria-label="上一页"
        onClick={() => jump(Math.max(0, offset - size))}
      >
        <ChevronLeft size={16} />
      </button>
      {offset + 1}–{Math.min(total, offset + size)} / {total}
      <button
        className="icon"
        type="button"
        disabled={offset + size >= total}
        aria-label="下一页"
        onClick={() => jump(offset + size)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  )
}
function Recent({ load, showBatch }: Pick<Props, 'load' | 'showBatch'>) {
  const [offset, jump] = useState(0)
  const [retry, reload] = useState(0)
  const [data, show] = useState<TicketHistory>()
  const [error, report] = useState('')
  useEffect(() => {
    let current = true
    report('')
    show(undefined)
    load(offset).then(
      (result) => {
        if (current) show(result)
      },
      () => {
        if (current) report('导入记录暂时不可用。')
      },
    )
    return () => {
      current = false
    }
  }, [load, offset, retry])
  if (error)
    return (
      <p role="alert" className="ti-error">
        {error}
        <button className="link" onClick={() => reload(retry + 1)}>
          重新加载
        </button>
      </p>
    )
  if (!data) return <p role="status">正在读取导入记录…</p>
  if (!data.total)
    return (
      <p className="ti-empty" role="status">
        暂无导入记录。成功导入后可在此查看批次。
      </p>
    )
  return (
    <>
      {data.items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="ti-history"
          onClick={() => showBatch(item.id)}
        >
          <span>
            <strong>
              导入 {item.added} 条 · 跳过 {item.skipped} 条
            </strong>
            <small>
              {item.by.name} · {item.createdAt.slice(0, 16).replace('T', ' ')} UTC
            </small>
            <code>{item.id}</code>
          </span>
          <span>
            查看本批收件 <ChevronRight size={14} aria-hidden />
          </span>
        </button>
      ))}
      <Pages total={data.total} size={historyLimit} jump={jump} offset={offset} />
    </>
  )
}
const statusNames = { add: '新增', skip: '跳过', conflict: '冲突' }
const stateNames = { pending: '待整理', linked: '已关联', dismissed: '已忽略' }
function Summary({ decision }: { decision: Decision }) {
  const prior = decision.existing
  return (
    <p className={'ti-reason ' + decision.status}>
      {prior && (
        <>
          项目已有 · {stateNames[prior.state]} {prior.requirement}
        </>
      )}
      {decision.otherLine && <>与文件第 {decision.otherLine} 行比对</>}
      {decision.status === 'skip' && ' · 内容一致'}
      {decision.changes && <> · {decision.changes.map((f) => fields[f]).join('、')}不同</>}
    </p>
  )
}
function ReviewRows({ review, rows }: { review: TicketPreview; rows: TicketRow[] }) {
  const [offset, jump] = useState(0)
  const [filter, choose] = useState<Decision['status'] | 'all'>(
    review.conflicts ? 'conflict' : 'all',
  )
  const items = review.items
    .map((item, i) => ({ item, row: rows[i]! }))
    .filter(({ item }) => filter === 'all' || item.status === filter)
  const top = useRef<HTMLDivElement>(null)
  return (
    <>
      <div className="ti-filters" ref={top}>
        {(['all', 'add', 'skip', 'conflict'] as const).map((s) => (
          <button
            type="button"
            key={s}
            aria-pressed={filter === s}
            onClick={() => {
              choose(s)
              jump(0)
            }}
          >
            {s === 'all' ? '全部' : statusNames[s]}{' '}
            <b>
              {s === 'all'
                ? rows.length
                : s === 'add'
                  ? review.added
                  : s === 'skip'
                    ? review.skipped
                    : review.conflicts}
            </b>
          </button>
        ))}
      </div>
      {!items.length && <p className="ti-empty">此分类没有工单。</p>}
      {items.slice(offset, offset + 10).map(({ item, row }) => (
        <div className="ti-record" key={row.line}>
          <details>
            <summary>
              <span className={'ti-state ' + item.status}>{statusNames[item.status]}</span> 第{' '}
              {row.line} 行 · {row.system} · <code>{row.ticket}</code>
            </summary>
            <div>
              {row.author ?? '未记录提交人'}
              {row.opened && ' · ' + row.opened}
            </div>
            {row.title && <strong>{row.title}</strong>}
            {row.body && <p className="ti-body">{row.body}</p>}
          </details>
          {item.status !== 'add' && <Summary decision={item} />}
        </div>
      ))}
      <Pages
        offset={offset}
        size={10}
        total={items.length}
        jump={(value) => {
          jump(value)
          top.current?.querySelector('button[aria-pressed=true]')?.focus()
        }}
      />
    </>
  )
}
function Columns({
  picked,
  update,
  system,
  rename,
  check,
}: {
  picked: Mapped
  update: (next: Mapping) => void
  system: string
  rename: (s: string) => void
  check: Parsed
}) {
  const { mapping, file } = picked
  return (
    <>
      <p className="ti-info">
        {file.records.length} 条 · 未映射 {check.ignored} 列
      </p>
      <div className="ti-map">
        {order.map((key) => (
          <label key={key}>
            <span>
              {fields[key]}
              {key === 'ticket' || key === 'system' ? '（必填）' : ''}
            </span>
            <select
              aria-label={fields[key]}
              value={mapping[key]}
              onChange={(e) => update({ ...mapping, [key]: Number(e.target.value) })}
            >
              <option value={-1}>
                {key === 'system' ? '统一填写' : key === 'ticket' ? '选择原编号列' : '不导入'}
              </option>
              {file.headers.map((title, i) => (
                <option key={i} value={i}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        ))}
        {mapping.system < 0 && (
          <label>
            <span>统一来源</span>
            <input
              aria-label="统一来源"
              value={system}
              maxLength={64}
              onChange={(e) => rename(e.target.value)}
              placeholder="如 旧客服系统"
            />
          </label>
        )}
      </div>
      <p className="ti-muted">标题和正文至少选择一列。原创建时间可用日期或带时区的时间戳。</p>
      {!!check.errors.length && (
        <div role="alert" className="ti-error">
          {check.errors.slice(0, 4).map((e) => (
            <p key={e.line}>
              {e.line ? '第 ' + e.line + ' 行 · ' : ''}
              {e.message}
            </p>
          ))}
          {check.errors.length > 4 && (
            <details>
              <summary>另有 {check.errors.length - 4} 行错误</summary>
              {check.errors.slice(4).map((e) => (
                <p key={e.line}>
                  第 {e.line} 行 · {e.message}
                </p>
              ))}
            </details>
          )}
        </div>
      )}
      {!!check.rows.length && (
        <div className="ti-local">
          <strong>本地预览 · 前 {Math.min(3, check.rows.length)} 条有效数据</strong>
          {check.rows.slice(0, 3).map((row) => (
            <div key={row.line}>
              第 {row.line} 行 · {row.system} · <code>{row.ticket}</code> ·{' '}
              {(row.title || row.body || '').slice(0, 110)}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export function TicketDialog({
  Modal,
  project,
  stale,
  close,
  preview,
  save,
  showBatch,
  load,
}: Props) {
  const [history, browse] = useState(false)
  const [picked, select] = useState<Mapped>()
  const [system, rename] = useState('')
  const [busy, wait] = useState('')
  const [error, report] = useState('')
  const [result, review] = useState<Result>()
  const [agreed, agree] = useState(false)
  const [batch, success] = useState('')
  const start = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  const section = history ? 'history' : batch ? 'done' : result ? 'review' : 'choose'
  const check = useMemo(
    () => picked && mapTickets(picked.file, picked.mapping, system),
    [picked, system],
  )
  useEffect(() => {
    start.current?.focus()
  }, [section])
  async function act(text: string, action: () => Promise<void>) {
    if (active.current) return
    active.current = true
    report('')
    wait(text)
    try {
      await action()
    } catch (err) {
      report(err instanceof Error ? err.message : '操作未完成，请重试。')
    } finally {
      wait('')
      active.current = false
    }
  }
  function read(file: File | undefined) {
    select(undefined)
    report('')
    rename('')
    if (!file) return
    void act('正在本地解析…', async () => {
      const parsed = await readCsv(file)
      select({ file: parsed, mapping: infer(parsed), name: file.name })
    })
  }
  function inspect() {
    if (!check || check.errors.length || stale) return
    void act('正在核对重复与冲突…', async () => {
      const summary = await preview(check.rows)
      agree(false)
      review({ rows: check.rows, review: summary, key: crypto.randomUUID() })
    })
  }
  function commit() {
    const token = result?.review.token
    if (!result || !token || !agreed || stale) return
    void act('正在导入…', async () => success(await save(result.rows, token, result.key)))
  }
  return (
    <Modal
      title="导入工单"
      wide
      busy={!!busy}
      close={() => {
        if (!active.current) close()
      }}
    >
      <div className="ti-root">
        <div className="ti-top" tabIndex={-1} ref={start}>
          <div className="ti-filters">
            <button
              type="button"
              aria-pressed={!history}
              disabled={!!busy}
              onClick={() => browse(false)}
            >
              <FileUp size={15} aria-hidden />
              导入 CSV
            </button>
            <button
              type="button"
              aria-pressed={history}
              disabled={!!busy}
              onClick={() => browse(true)}
            >
              <History size={15} aria-hidden />
              导入记录
            </button>
          </div>
          <span>项目 · {project}</span>
        </div>
        {history ? (
          <Recent load={load} showBatch={showBatch} />
        ) : (
          <>
            {batch && result ? (
              <div className="ti-finish">
                <CheckCheck size={22} aria-hidden />
                <strong>
                  已导入 {result.review.added} 条，跳过 {result.review.skipped} 条。
                </strong>
                <p>
                  批次 <code>{batch}</code>
                </p>
                <button type="button" className="primary" onClick={() => showBatch(batch)}>
                  查看本批收件
                </button>
              </div>
            ) : result ? (
              <>
                <p className="ti-info">按来源系统与工单编号检查。展开行可核对原文。</p>
                <ReviewRows {...result} />
                {result.review.conflicts > 0 ? (
                  <p role="alert" className="ti-error">
                    有冲突，整批未写入。请核对差异，修正文件或映射后再预览。
                  </p>
                ) : !result.review.added ? (
                  <p className="ti-info">全部重复，无需导入。已有收件与状态保持不变。</p>
                ) : (
                  <label className="ti-consent">
                    <input
                      type="checkbox"
                      checked={agreed}
                      disabled={!!busy}
                      onChange={(e) => agree(e.target.checked)}
                    />
                    <span>
                      已核对目标和内容，仅将新增工单放入待整理区。不会调用 AI 或回告原渠道。
                    </span>
                  </label>
                )}
              </>
            ) : (
              <>
                <div className="ti-download">
                  <button
                    type="button"
                    className="link"
                    onClick={() => download('vibeone-tickets-template.csv', template)}
                  >
                    <Download size={14} />
                    下载模板
                  </button>
                  <button
                    type="button"
                    className="link"
                    onClick={() => download('vibeone-tickets-example.csv', example)}
                  >
                    <Download size={14} />
                    下载样例
                  </button>
                </div>
                <p className="ti-muted">
                  UTF-8 CSV，最多 256 KiB、200 条、40
                  列。文件在浏览器本地读取，点击预览后仅发送映射字段和行号到本项目。
                </p>
                <label className="ti-file-wrap">
                  <span>{picked ? '更换文件' : '选择 CSV 文件'}</span>
                  <strong>{picked?.name}</strong>
                  <input
                    className="ti-file"
                    type="file"
                    aria-label="选择 CSV 文件"
                    accept=".csv,text/csv"
                    disabled={!!busy}
                    onChange={(e) => {
                      read(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </label>
                <fieldset disabled={!!busy}>
                  {picked && check && (
                    <Columns
                      picked={picked}
                      system={system}
                      check={check}
                      rename={rename}
                      update={(mapping) => select({ ...picked, mapping })}
                    />
                  )}
                </fieldset>
              </>
            )}
            {busy && (
              <p className="ti-info" role="status">
                <LoaderCircle size={14} aria-hidden /> {busy}
              </p>
            )}
            {(error || stale) && !batch && (
              <p className="ti-error" role="alert">
                {stale ? '工作台信息已过期，暂停导入。请重试刷新。' : error}
              </p>
            )}
            {!batch && (
              <footer className="ti-actions">
                <button
                  type="button"
                  className="outline"
                  disabled={!!busy}
                  onClick={() => {
                    if (result) {
                      report('')
                      review(undefined)
                    } else close()
                  }}
                >
                  {result ? '调整映射' : '取消'}
                </button>
                {!result ? (
                  <button
                    type="button"
                    className="primary"
                    disabled={!!busy || !check || !!check.errors.length || stale}
                    onClick={inspect}
                  >
                    预览导入
                  </button>
                ) : (
                  result.review.token && (
                    <button
                      type="button"
                      className="primary"
                      disabled={!!busy || !agreed || stale}
                      onClick={commit}
                    >
                      确认导入 {result.review.added} 条
                    </button>
                  )
                )}
              </footer>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
