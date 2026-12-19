import { useId, useRef, useState, type ReactNode, type ComponentType } from 'react'
import { ArrowLeft, ArrowRight, Download, FileCheck2, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { engineLabels } from '../../packages/contracts/catalog.ts'
import { downloadJson } from '../../apps/web/src/download.ts'
import {
  maxPaths,
  proposedRoutes,
  routeDraft,
  unwrapTemplate,
  type RouteDraft,
  type TrafficTemplate,
  type TrafficPath,
} from './gateway-rules.ts'
import './gateway-view.css'

function same(a: TrafficPath, b: TrafficPath) {
  return (
    a.traffic.length === b.traffic.length &&
    a.traffic.every(({ pool, weight }) =>
      b.traffic.some((v) => v.pool === pool && v.weight === weight),
    )
  )
}
function comparison(previous: TrafficPath[], proposed: TrafficPath[]) {
  return proposed
    .map((row) => {
      const before = previous.find((p) => p.prefix === row.prefix)
      return { row, before, changed: !before || !same(before, row) }
    })
    .sort((a, b) => Number(b.changed) - Number(a.changed))
}
export function PoolLabels({ route }: { route: TrafficPath }) {
  return (
    <span className="gt-pools">
      {route.traffic.map(({ pool, weight }) => (
        <span key={pool}>
          {pool} <b>{weight}%</b>
        </span>
      ))}
    </span>
  )
}
export function RouteChanges({
  previous,
  proposed,
  rollback = false,
  local = false,
}: {
  previous: TrafficPath[]
  proposed: TrafficPath[]
  rollback?: boolean
  local?: boolean
}) {
  const changes = comparison(previous, proposed)
  return (
    <section className="gt-changes" aria-label={rollback ? '路由回滚对比' : '路由变更对比'}>
      <div className="gt-count">
        <strong>{rollback ? '回滚分流' : '分流对比'}</strong>
        <span>
          {changes.filter((c) => c.changed).length} / {changes.length} 条路径有变化
        </span>
      </div>
      {changes.map(({ row, before, changed }) => (
        <div key={row.prefix} className="gt-change">
          <div>
            <code>{row.prefix}</code>
            <span className={changed ? 'gt-accent' : ''}>{changed ? '调整' : '保持'}</span>
          </div>
          {before && changed && (
            <div>
              <span>{local ? '参照' : rollback ? '原发布' : '当前'}</span>
              <PoolLabels route={before} />
            </div>
          )}
          <div>
            <span>{!changed ? '分流' : rollback ? '回滚到' : '候选'}</span>
            <PoolLabels route={row} />
          </div>
        </div>
      ))}
    </section>
  )
}
function weight(value: string | null) {
  return value !== null && /^(0|[1-9][0-9]?|100)$/.test(value) ? Number(value) : 0
}
function total(route: RouteDraft) {
  return route.weights.reduce<number>((n, x) => n + weight(x), 0)
}
function acceptable(route: RouteDraft) {
  return (
    total(route) === 100 &&
    route.weights.filter((x) => weight(x) > 0).length <= 8 &&
    route.weights.every((x) => x === null || x === '0' || weight(x) > 0)
  )
}
export function PathMatrix({
  paths,
  aliases,
  probe,
  adjust,
  collapse,
  initial = 0,
}: {
  paths: RouteDraft[]
  aliases: string[]
  probe?: string
  adjust: (next: RouteDraft[]) => void
  collapse?: (remaining: RouteDraft) => void
  initial?: number
}) {
  const [selection, select] = useState(initial)
  const i = Math.min(paths.length - 1, selection)
  const row = paths[i]!
  const prefixField = useRef<HTMLInputElement>(null)
  const nav = useRef<HTMLSelectElement>(null)
  const active = useId()
  const editable = !!collapse
  const valid = acceptable(row)
  const remaining = paths.filter((_, n) => n !== i)
  const blocked = editable && remaining.length === 1 && remaining[0]!.weights.includes(null)
  function change(patch: Partial<RouteDraft>) {
    adjust(paths.map((r, n) => (n === i ? { ...r, ...patch } : r)))
  }
  function changeWeight(index: number, value: string | null) {
    change({ weights: row.weights.map((w, k) => (k === index ? value : w)) })
  }
  function remove() {
    if (remaining.length === 1) {
      collapse?.(remaining[0]!)
      return
    }
    adjust(remaining)
    select(Math.max(0, i - 1))
    requestAnimationFrame(() => nav.current?.focus())
  }
  return (
    <section className="gt-matrix" aria-label="逐路径分流">
      <header className="gt-count">
        <strong>分流路径 · {paths.length}</strong>
        {editable && (
          <button
            type="button"
            className="link"
            disabled={paths.length >= maxPaths}
            onClick={() => {
              adjust([...paths, { prefix: '', weights: aliases.map(() => null) }])
              select(paths.length)
              requestAnimationFrame(() => prefixField.current?.focus())
            }}
          >
            <Plus size={14} />
            添加路径
          </button>
        )}
      </header>
      <div className="gt-nav">
        <select ref={nav} aria-label="编辑路径" value={i} onChange={(e) => select(+e.target.value)}>
          {paths.map((r, n) => (
            <option key={n} value={n}>
              {n + 1}. {r.prefix || '待填写'} · {total(r)}%{acceptable(r) ? '' : ' · 待核对'}
            </option>
          ))}
        </select>
        {editable && (
          <button
            type="button"
            className="icon"
            aria-label="移除当前路径"
            disabled={blocked}
            onClick={remove}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {blocked && <small>单路径默认允许所有上游。保留的路径有限制，请先核对其授权。</small>}
      {editable && (
        <label>
          路径前缀
          <input
            ref={prefixField}
            value={row.prefix}
            placeholder="/orders/"
            autoComplete="off"
            maxLength={90}
            required
            onChange={(e) => change({ prefix: e.target.value })}
          />
          <small>
            {row.prefix === '/'
              ? '根路径会接收此域名的其他请求。'
              : '以斜线开头和结尾，优先匹配最长的完整路径段。'}
          </small>
          {probe && row.prefix.endsWith('/') && (
            <small>健康检查 · {row.prefix + probe.slice(1)}</small>
          )}
        </label>
      )}
      <div className="receiver-label">
        <strong>{editable ? '允许的上游' : '上游权重'}</strong>
        <span className="grow" />
        <strong role="status" id={active} className={valid ? '' : 'bad'}>
          合计 {total(row)}%
        </strong>
      </div>
      <div className="receiver-meter" aria-hidden="true">
        {row.weights.map((v, n) => (
          <span key={n} style={{ width: weight(v) + '%' }} />
        ))}
      </div>
      <small>
        {editable ? '勾选后允许使用。' : ''}0 表示备用，最多启用 8 个。权重为整数，合计 100%。
      </small>
      {aliases.map((alias, n) => {
        const v = row.weights[n],
          label = alias || '上游 ' + (n + 1)
        if (!editable && v === null) return null
        return (
          <div className="gt-weight" key={n}>
            {editable ? (
              <label className="connector-choice">
                <input
                  type="checkbox"
                  aria-label={'允许 ' + label}
                  checked={v !== null}
                  onChange={(e) => changeWeight(n, e.target.checked ? '0' : null)}
                />
                {label}
              </label>
            ) : (
              <span>{label}</span>
            )}
            <input
              type="text"
              inputMode="numeric"
              required
              maxLength={3}
              autoComplete="off"
              aria-label={label + ' 权重 %'}
              aria-describedby={active}
              value={v ?? ''}
              placeholder="—"
              disabled={v === null}
              onChange={(e) => changeWeight(n, e.target.value)}
            />
            <span>%</span>
          </div>
        )
      })}
    </section>
  )
}

type ModalType = ComponentType<{
  title: string
  close: () => void
  children: ReactNode
  busy?: boolean
}>
export function TrafficLauncher({ Modal, project }: { Modal: ModalType; project: string }) {
  const [open, set] = useState(false)
  return (
    <>
      <button type="button" className="outline" onClick={() => set(true)}>
        调整分流
      </button>
      {open && <TrafficModal Modal={Modal} project={project} close={() => set(false)} />}
    </>
  )
}
function TrafficModal({
  Modal,
  project,
  close,
}: {
  Modal: ModalType
  project: string
  close: () => void
}) {
  const [source, save] = useState<TrafficTemplate>()
  const [paths, set] = useState<RouteDraft[]>([])
  const [review, show] = useState<ReturnType<typeof proposedRoutes>>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const warning = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  function focus() {
    requestAnimationFrame(() => {
      if (scroll.current) scroll.current.scrollTop = 0
      heading.current?.focus()
    })
  }
  function alert(message: string) {
    fail(message)
    requestAnimationFrame(() => warning.current?.focus())
  }
  async function read(file: File) {
    wait(true)
    fail('')
    tell('')
    save(undefined)
    set([])
    show(undefined)
    try {
      if (file.size > 65536 || !file.size) throw Error()
      const template = unwrapTemplate(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())),
        project,
      )
      set(routeDraft(template).paths)
      save(template)
      focus()
    } catch {
      alert('请选择当前项目的分流模板，文件须为不超过 64 KiB 的 JSON。')
    } finally {
      wait(false)
    }
  }
  function compare() {
    if (!source || busy) return
    try {
      const result = proposedRoutes(source, paths)
      if (!comparison(source.paths, result.rows).some((x) => x.changed))
        throw Error('分流与参照版本相同，请调整权重后再比较。')
      show(result)
      fail('')
      tell('')
      focus()
    } catch (reason) {
      alert(reason instanceof Error ? reason.message : '请检查每条路径的权重。')
    }
  }
  return (
    <Modal title="调整分流" close={close} busy={busy}>
      <form
        className="form-frame receiver-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!review) compare()
        }}
      >
        <div className="receiver-step">
          <span>{review ? 3 : source ? 2 : 1} / 3</span>
          <h3 ref={heading} tabIndex={-1}>
            {review ? '核对变更' : source ? '调整权重' : '选择分流模板'}
          </h3>
          <small>{project}</small>
        </div>
        <div ref={scroll} className="form-fields">
          <fieldset disabled={busy}>
            {error && (
              <div role="alert" tabIndex={-1} className="connection-warning" ref={warning}>
                {error}
              </div>
            )}
            {!source ? (
              <>
                <p>
                  选择接入向导下载的分流模板，或在接收器上用 <code>runtime -- traffic</code>{' '}
                  导出的模板。只在当前页面读取。
                </p>
                <label className="receiver-file">
                  <FileCheck2 size={16} />
                  选择模板文件
                  <input
                    type="file"
                    accept=".json,application/json"
                    ref={upload}
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0]
                      e.currentTarget.value = ''
                      if (file) void read(file)
                    }}
                  />
                </label>
                <p role="status">
                  {busy ? '正在核对模板…' : '模板只含公开目标与分流规则。请勿上传私有配置或密钥。'}
                </p>
              </>
            ) : (
              <>
                <div className="gt-caption">
                  <strong>
                    {engineLabels[source.target.kind]} · {source.target.name}
                  </strong>
                  <span>
                    {source.environment} / {source.target.scope}
                  </span>
                  <small>
                    {source.digest
                      ? '参照制品 · ' + source.digest.slice(7, 19)
                      : '接入向导草案 · 尚未关联已入库制品'}
                  </small>
                  <details>
                    <summary>核对策略与来源</summary>
                    <div>制品包 · {source.target.package}</div>
                    {source.digest && <div>参照 · {source.digest}</div>}
                    <div>策略 · {source.target.profile}</div>
                  </details>
                </div>
                {review ? (
                  <>
                    <RouteChanges previous={source.paths} proposed={review.rows} local />
                    <p>
                      供 CI 核对并打包到 <code>routes/{source.target.name}.json</code>
                      。下载不会发布，当前线上版本仍需在发布前重新核验。
                    </p>
                    <details>
                      <summary>查看候选文件</summary>
                      <pre>{JSON.stringify(review.file, null, 2)}</pre>
                    </details>
                  </>
                ) : (
                  <>
                    <PathMatrix
                      paths={paths}
                      aliases={routeDraft(source).aliases}
                      adjust={(next) => {
                        fail('')
                        tell('')
                        set(next)
                      }}
                    />
                    <button
                      type="button"
                      className="link gt-reset"
                      onClick={() => {
                        fail('')
                        tell('已恢复模板权重。')
                        set(routeDraft(source).paths)
                      }}
                    >
                      <RotateCcw size={14} />
                      恢复模板权重
                    </button>
                  </>
                )}
                {notice && <p role="status">{notice}</p>}
              </>
            )}
          </fieldset>
        </div>
        <footer className="actions">
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={() => {
              if (review) {
                show(undefined)
                tell('')
                focus()
              } else if (source) {
                set([])
                save(undefined)
                tell('')
                fail('')
                focus()
              } else close()
            }}
          >
            {source && <ArrowLeft size={14} />}
            {review ? '返回编辑' : source ? '更换模板' : '取消'}
          </button>
          <span className="grow" />
          {review && source ? (
            <button
              type="button"
              className="primary"
              onClick={() => {
                downloadJson(
                  new TextEncoder().encode(JSON.stringify(review.file, null, 2) + '\n'),
                  source.target.name + '.json',
                )
                tell('已生成候选文件，请与模板一同交由 CI 核对。')
              }}
            >
              <Download size={15} />
              下载候选文件
            </button>
          ) : source ? (
            <button className="primary" type="submit">
              比较变更
              <ArrowRight size={15} />
            </button>
          ) : null}
        </footer>
      </form>
    </Modal>
  )
}
