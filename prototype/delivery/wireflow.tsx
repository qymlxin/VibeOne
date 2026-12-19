import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CircleCheck,
  FileQuestion,
  LoaderCircle,
  Monitor,
  PanelTop,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react'
import './wireflow.css'

export type ScreenSpec = {
  title: string
  caption: string
  kind: 'list' | 'form' | 'summary'
  fields: { label: string; value: string }[]
  action: string
  empty: string
  error: string
}
export const widths = [720, 320] as const
export const modes = ['ready', 'loading', 'empty', 'error'] as const
export type Viewport = (typeof widths)[number]
export type Mode = (typeof modes)[number]
export type LayoutIssue = { index: number; width: Viewport; mode: Mode }
export type LayoutReport = {
  checked: number
  issues: LayoutIssue[]
  navigated: boolean
  retried: boolean
}
const states: Record<Mode, string> = {
  ready: '正常',
  loading: '加载',
  empty: '空数据',
  error: '错误',
}
const kinds = { list: '列表', form: '表单', summary: '摘要' }
const template = (name: string): ScreenSpec => ({
  title: name.slice(0, 64),
  caption: '请核对以下信息。',
  kind: 'form',
  fields: [{ label: '名称', value: '示例内容' }],
  action: '确认',
  empty: '暂无可用内容',
  error: '加载失败，请稍后重试',
})
const blankField = () => ({ label: '', value: '' })
export function FlowEditor({
  screens,
  onChange,
  name,
  required = false,
}: {
  screens: ScreenSpec[]
  onChange: (pages: ScreenSpec[]) => void
  name: string
  required?: boolean
}) {
  const [selected, select] = useState(0)
  const index = Math.min(selected, Math.max(0, screens.length - 1))
  const active = screens[index]
  function add() {
    const n = screens.length
    onChange([...screens, template(n ? '页面 ' + (n + 1) : name)])
    select(n)
  }
  function remove() {
    onChange(screens.filter((_, i) => i !== index))
    select(Math.max(0, index - 1))
  }
  function move(step: number) {
    const copy = screens.slice()
    const page = copy.splice(index, 1)[0]!
    copy.splice(index + step, 0, page)
    onChange(copy)
    select(index + step)
  }
  function patch(fields: Partial<ScreenSpec>) {
    onChange(screens.map((s, i) => (i === index ? { ...s, ...fields } : s)))
  }
  function edit(
    field: 'title' | 'caption' | 'action' | 'empty' | 'error',
    label: string,
    limit: number,
  ) {
    return (
      <label>
        {label}
        <input
          required
          value={active![field]}
          maxLength={limit}
          onChange={(e) => patch({ [field]: e.target.value })}
        />
      </label>
    )
  }
  return (
    <section className="wire-editor" aria-label="页面原型">
      <input type="hidden" name="wirePages" value={JSON.stringify(screens)} />
      <div className="wire-line">
        <PanelTop size={16} />
        <strong>页面原型</strong>
        <small>{required ? '项目必需' : screens.length ? screens.length + ' / 6' : '选填'}</small>
        <span className="wire-grow" />
        <button type="button" onClick={add} disabled={screens.length >= 6}>
          <Plus size={14} />
          {screens.length ? '新增一页' : '添加页面'}
        </button>
      </div>
      {!active ? (
        <p>用示例内容串联业务流程。保存方案后可走查桌面与手机布局。</p>
      ) : (
        <>
          <div className="wire-line wire-pages">
            <select
              aria-label="编辑原型页面"
              value={index}
              onChange={(e) => select(Number(e.target.value))}
            >
              {screens.map((s, i) => (
                <option key={i} value={i}>
                  第 {i + 1} 页 · {s.title || '未命名'}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="前移页面"
              onClick={() => move(-1)}
              disabled={index === 0}
            >
              <ArrowUp size={15} />
            </button>
            <button
              type="button"
              aria-label="后移页面"
              onClick={() => move(1)}
              disabled={index === screens.length - 1}
            >
              <ArrowDown size={15} />
            </button>
            <button type="button" aria-label="移除当前页面" onClick={remove}>
              <Trash2 size={15} />
            </button>
          </div>
          <div className="wire-columns">
            {edit('title', '页面标题', 64)}
            <label>
              页面布局
              <select
                value={active.kind}
                onChange={(e) => patch({ kind: e.target.value as ScreenSpec['kind'] })}
              >
                {Object.entries(kinds).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {edit('caption', '页面说明', 160)}
          <div className="wire-line">
            <strong>展示内容</strong>
            <small>{active.fields.length} / 8</small>
            <span className="wire-grow" />
            <button
              type="button"
              disabled={active.fields.length === 8}
              onClick={() => patch({ fields: [...active.fields, blankField()] })}
            >
              <Plus size={14} />
              添加字段
            </button>
          </div>
          {active.fields.map((field, i) => (
            <div className="wire-field" key={i}>
              {(['label', 'value'] as const).map((key) => (
                <input
                  key={key}
                  placeholder={key === 'label' ? '字段' : '示例值'}
                  aria-label={(key === 'label' ? '字段名称 ' : '示例值 ') + (i + 1)}
                  required
                  maxLength={key === 'label' ? 48 : 120}
                  value={field[key]}
                  onChange={(e) =>
                    patch({
                      fields: active.fields.map((f, j) =>
                        i === j ? { ...f, [key]: e.target.value } : f,
                      ),
                    })
                  }
                />
              ))}
              <button
                type="button"
                aria-label={'删除字段 ' + (i + 1)}
                disabled={active.fields.length === 1}
                onClick={() => patch({ fields: active.fields.filter((_, j) => j !== i) })}
              >
                <X size={14} />
              </button>
            </div>
          ))}
          {edit('action', '主操作文案', 32)}
          <div className="wire-columns">
            {edit('empty', '空数据提示', 120)}
            {edit('error', '错误提示', 120)}
          </div>
          <p>
            主操作{index === screens.length - 1 ? '完成流程' : '进入第 ' + (index + 2) + ' 页'}
            。试填内容仅在预览时使用。
          </p>
        </>
      )}
    </section>
  )
}

function Canvas({
  page,
  index,
  total,
  width,
  mode,
  advance,
  back,
  retry,
  done = false,
  measuring = false,
}: {
  page: ScreenSpec
  index: number
  total: number
  width: Viewport
  mode: Mode
  advance?: () => void
  back?: () => void
  retry?: () => void
  done?: boolean
  measuring?: boolean
}) {
  const [picked, set] = useState(0)
  return (
    <div
      className="wire-device"
      style={{ width }}
      data-viewport={width}
      data-mode={mode}
      data-index={index}
    >
      <div className="wire-chrome">
        <i />
        <i />
        <i />
        <span>
          页面 {index + 1} / {total}
        </span>
      </div>
      {done ? (
        <div className="wire-center">
          <CircleCheck size={25} />
          <strong>主流程已走完</strong>
          <button type="button" onClick={back}>
            重新体验
          </button>
        </div>
      ) : (
        <div className="wire-body">
          <strong className="wire-title">{page.title}</strong>
          <p>{page.caption}</p>
          {mode === 'loading' ? (
            <div className="wire-center">
              <LoaderCircle size={22} />
              <span>正在加载…</span>
            </div>
          ) : mode === 'error' ? (
            <div className="wire-center wire-error">
              <AlertTriangle size={22} />
              <span>{page.error}</span>
              <button type="button" onClick={retry}>
                重试
              </button>
            </div>
          ) : mode === 'empty' ? (
            <div className="wire-center">
              <FileQuestion size={23} />
              <span>{page.empty}</span>
            </div>
          ) : (
            <>
              <div className={'wire-values wire-' + page.kind}>
                {page.fields.map((field, i) =>
                  page.kind === 'form' ? (
                    <label key={i}>
                      {field.label}
                      <input
                        autoComplete="off"
                        readOnly={measuring}
                        tabIndex={measuring ? -1 : undefined}
                        aria-label={'试填 ' + field.label}
                        defaultValue={field.value}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.preventDefault()
                        }}
                      />
                    </label>
                  ) : page.kind === 'list' ? (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={picked === i}
                      onClick={() => set(i)}
                    >
                      <span>{field.label}</span>
                      <strong>{field.value}</strong>
                      {picked === i && <Check size={14} />}
                    </button>
                  ) : (
                    <div key={i}>
                      <span>{field.label}</span>
                      <strong>{field.value}</strong>
                    </div>
                  ),
                )}
              </div>
              <div className="wire-line wire-action">
                {index > 0 && (
                  <button type="button" aria-label="返回上一页" onClick={back}>
                    <ArrowLeft size={14} />
                    上一步
                  </button>
                )}
                <span className="wire-grow" />
                <button type="button" className="wire-submit" onClick={advance}>
                  {page.action}
                  <ArrowRight size={14} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Measure({
  screens,
  result,
}: {
  screens: ScreenSpec[]
  result: (report: Pick<LayoutReport, 'checked' | 'issues'>) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let closed = false
    const test = async () => {
      await document.fonts.ready
      if (closed || !root.current) return
      const issues: LayoutIssue[] = []
      const frames = [...root.current.querySelectorAll<HTMLElement>('.wire-device')]
      for (const frame of frames) {
        const width = Number(frame.dataset.viewport) as Viewport
        const overflow =
          Math.abs(frame.getBoundingClientRect().width - width) > 1 ||
          [frame, ...frame.querySelectorAll<HTMLElement>('*:not(input,svg,svg *)')].some(
            (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1,
          )
        if (overflow)
          issues.push({
            index: Number(frame.dataset.index),
            width,
            mode: frame.dataset.mode as Mode,
          })
      }
      result({ checked: frames.length, issues })
    }
    void test()
    return () => {
      closed = true
    }
  }, [screens, result])
  return (
    <div aria-hidden="true" inert className="wire-measure" ref={root}>
      {screens.map((page, index) =>
        widths.map((width) =>
          modes.map((mode) => (
            <Canvas
              key={index + '-' + width + mode}
              measuring
              page={page}
              total={screens.length}
              index={index}
              width={width}
              mode={mode}
            />
          )),
        ),
      )}
    </div>
  )
}

export function FlowPreview({
  screens,
  report,
}: {
  screens: ScreenSpec[]
  report?: (data: LayoutReport | undefined) => void
}) {
  const [width, resize] = useState<Viewport>(720),
    [index, change] = useState(0),
    [mode, show] = useState<Mode>('ready')
  const [done, finish] = useState(false)
  const [tested, set] = useState({ navigated: false, retried: false })
  const [layout, analyzed] = useState<Pick<LayoutReport, 'checked' | 'issues'>>()
  const [retryKey, repeat] = useState(0)
  useEffect(() => {
    if (report) report(layout ? { ...layout, ...tested } : undefined)
  }, [layout, report, tested])
  function advance() {
    if (index < screens.length - 1) change(index + 1)
    else {
      finish(true)
      set((t) => ({ ...t, navigated: true }))
    }
  }
  function reset() {
    change(0)
    finish(false)
    show('ready')
  }
  return (
    <section className="wire-preview" aria-label="原型预览">
      <div className="wire-line">
        <div className="wire-switch" role="group" aria-label="选择预览宽度">
          {widths.map((x) => (
            <button type="button" key={x} aria-pressed={width === x} onClick={() => resize(x)}>
              {x === 720 ? <Monitor size={14} /> : <Smartphone size={14} />}
              {x === 720 ? '桌面' : '手机'}
            </button>
          ))}
        </div>
        <span className="wire-grow" />
        <div className="wire-switch" role="group" aria-label="选择预览状态">
          {modes.map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={mode === m}
              onClick={() => {
                show(m)
                finish(false)
              }}
            >
              {states[m]}
            </button>
          ))}
        </div>
        <button type="button" aria-label="重置预览" onClick={reset}>
          <RefreshCw size={15} />
        </button>
      </div>
      <div className="wire-stage">
        <Canvas
          key={index + '-' + mode + '-' + done}
          page={screens[index]!}
          index={index}
          total={screens.length}
          width={width}
          mode={mode}
          done={done}
          advance={advance}
          back={done ? reset : () => change((i) => i - 1)}
          retry={() => {
            set((t) => ({ ...t, retried: true }))
            show('ready')
          }}
        />
      </div>
      {report && (
        <>
          {!layout && <Measure key={retryKey} screens={screens} result={analyzed} />}
          <div role="status" className="wire-progress">
            <span data-pass={!!layout && !layout.issues.length}>
              <Check size={14} />
              {layout
                ? layout.checked - layout.issues.length + ' / ' + layout.checked + ' 项布局'
                : '正在检查布局…'}
            </span>
            <span data-pass={tested.navigated}>
              <Check size={14} />
              走完主流程
            </span>
            <span data-pass={tested.retried}>
              <Check size={14} />
              错误重试
            </span>
          </div>
          {layout && layout.issues.length > 0 && (
            <div role="alert">
              第 {layout.issues[0]!.index + 1} 页 {layout.issues[0]!.width}px ·{' '}
              {states[layout.issues[0]!.mode]}存在横向溢出。
              <button
                type="button"
                onClick={() => {
                  analyzed(undefined)
                  repeat((i) => i + 1)
                }}
              >
                重新检查
              </button>
            </div>
          )}
          <p className="wire-guide">
            自动检查 320 / 720 px 两种宽度与四种状态。请依次点击主操作，再切到错误状态尝试重试。
          </p>
        </>
      )}
    </section>
  )
}
