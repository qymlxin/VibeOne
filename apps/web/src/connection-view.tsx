import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type ComponentType,
  type FormEvent,
} from 'react'
import {
  ArrowLeft,
  Boxes,
  Check,
  CheckCheck,
  ChevronDown,
  Clipboard,
  Database,
  Download,
  FileUp,
  GitPullRequest,
  Inbox,
  Layers,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import './connection-view.css'
import {
  visibleField,
  type Inputs,
  type Template as SchemaTemplate,
} from '../../../packages/contracts/catalog.ts'
import type { Draft, Installed, PlanReview } from '../../../packages/contracts/connections.ts'
type ModalType = ComponentType<{
  title: string
  close: () => void
  children: ReactNode
  busy?: boolean
}>
type Template = SchemaTemplate & { icon?: LucideIcon }
type Editor = { template: Template; installed?: Installed; draft?: Draft }
type Props = {
  project: string
  templates: Template[]
  installed: Installed[]
  Modal: ModalType
  prepare: (template: Template, values: Inputs, installed?: Installed) => Draft
  review: (draft: Draft[]) => Promise<PlanReview>
  save: (draft: Draft[]) => void
  restore: (input: string) => Draft[]
  commands: string
  initial?: Draft[]
  focusKind?: string
  remember?: (ops: Draft[]) => void
  extra?: (insert: (rows: Draft[]) => void, list: Draft[]) => ReactNode
}
const categories: { name: string; icon: LucideIcon }[] = [
  { name: '业务收集', icon: Inbox },
  { name: '开发与评审', icon: GitPullRequest },
  { name: '发布与网关', icon: Boxes },
  { name: '基础设施', icon: Database },
  { name: '通知与插件', icon: Webhook },
]
const actions = { add: '新增', replace: '替换', remove: '移除' }
function labelOf(template: Template, entry: Installed | Draft) {
  if ('label' in entry) return entry.label
  return entry.values.name || entry.values.id || (template.repeat ? entry.key : template.title)
}
function describe(error: unknown) {
  return error instanceof Error ? error.message : '处理失败，请稍后重试。'
}
function EditSheet({
  editor,
  prepare,
  finish,
  close,
}: {
  editor: Editor
  prepare: Props['prepare']
  finish: (op: Draft) => void
  close: () => void
}) {
  const { template, installed, draft } = editor
  const [values, edit] = useState<Inputs>(() => ({
    ...Object.fromEntries(template.fields.map((f) => [f.id, f.initial ?? ''])),
    ...(installed && template.repeat ? { id: installed.key.split('/')[1]! } : {}),
    ...(installed?.kind === 'dependency'
      ? { dependsOn: installed.dependsOn?.join('\n') ?? '' }
      : {}),
    ...(installed?.checksMount ? { checkMount: 'yes' } : {}),
    ...(installed?.windowSeconds
      ? { checkWindow: 'yes', windowSeconds: String(installed.windowSeconds) }
      : {}),
    ...draft?.values,
  }))
  const [error, fail] = useState('')
  const issue = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (error) issue.current?.focus()
  }, [error])
  function set(id: string, value: string) {
    edit((old) => {
      const updated = { ...old, [id]: value }
      for (const field of template.fields)
        if (field.confirmation && field.id !== id) updated[field.id] = 'no'
      return updated
    })
    fail('')
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    try {
      finish(prepare(template, values, installed))
    } catch (err) {
      const message = describe(err)
      if (message === error) issue.current?.focus()
      fail(message)
    }
  }
  return (
    <form className="form-frame connection-form" onSubmit={submit}>
      <div className="form-fields">
        <fieldset>
          <div className="connection-caption">{template.about}</div>
          {installed && (
            <div className="connection-warning">
              完整替换「{installed.label}」。请重新核对所有字段和凭据。
            </div>
          )}
          {template.fields
            .filter((f) => visibleField(f, values))
            .map((field) => {
              const { id, title, hint, type, options } = field
              const value = values[id] ?? ''
              const note = hint ? <small>{hint}</small> : null
              if (type === 'check')
                return (
                  <label key={id} className="connector-choice">
                    <input
                      type="checkbox"
                      checked={value === 'yes'}
                      onChange={(e) => set(id, e.target.checked ? 'yes' : 'no')}
                    />
                    <span>
                      {title}
                      {note}
                    </span>
                  </label>
                )
              if (type === 'multi')
                return (
                  <fieldset key={id} className="connection-multi">
                    <legend>{title}</legend>
                    {options?.map(([key, text]) => {
                      const active = value.split(',').filter(Boolean)
                      return (
                        <label key={key} className="connector-choice">
                          <input
                            type="checkbox"
                            checked={active.includes(key)}
                            onChange={(e) =>
                              set(
                                id,
                                (e.target.checked
                                  ? [...active, key]
                                  : active.filter((x) => x !== key)
                                ).join(','),
                              )
                            }
                          />
                          {text}
                        </label>
                      )
                    })}
                    {note}
                  </fieldset>
                )
              const shared = {
                value,
                onChange: (e: { target: { value: string } }) => set(id, e.target.value),
                name: id,
                required: !field.optional,
                autoComplete: 'off',
                'aria-label': title,
              }
              return (
                <label key={id}>
                  {title}
                  {field.optional && <em>选填</em>}
                  {type === 'select' ? (
                    <select {...shared}>
                      {options?.map(([key, text]) => (
                        <option key={key} value={key}>
                          {text}
                        </option>
                      ))}
                    </select>
                  ) : type === 'memo' ? (
                    <textarea
                      {...shared}
                      rows={3}
                      maxLength={field.limit ?? 1200}
                      placeholder={field.placeholder}
                    />
                  ) : (
                    <input
                      {...shared}
                      readOnly={!!installed && id === 'id'}
                      maxLength={field.limit ?? 512}
                      inputMode={type === 'number' ? 'decimal' : undefined}
                      placeholder={field.placeholder}
                    />
                  )}
                  {note}
                </label>
              )
            })}
          {template.credential && (
            <div className="connection-caption">
              <ShieldCheck size={16} aria-hidden />
              {template.credential}
            </div>
          )}
          {error && (
            <div ref={issue} className="connection-warning" role="alert" tabIndex={-1}>
              {error}
            </div>
          )}
        </fieldset>
      </div>
      <footer className="actions">
        <button className="outline" type="button" onClick={close}>
          取消
        </button>
        <span className="grow" />
        <button className="primary" type="submit">
          {draft ? '更新变更' : '加入方案'}
        </button>
      </footer>
    </form>
  )
}
const sourceNames = { generated: '主机生成', operator: '单独提供', preserved: '沿用' }
export function ConnectionView({
  project,
  templates,
  installed,
  Modal,
  prepare,
  review,
  save,
  restore,
  commands,
  extra,
  initial,
  focusKind,
  remember,
}: Props) {
  const [section, select] = useState(
      () => templates.find((t) => t.kind === focusKind)?.section ?? categories[0]!.name,
    ),
    [search, find] = useState('')
  const [list, setList] = useState<Draft[]>(initial ?? [])
  const [exported, setExported] = useState(false)
  function update(changes: Draft[]) {
    setList(changes)
    remember?.(changes)
    setExported(false)
  }
  const [editor, open] = useState<Editor>(),
    [reviewing, show] = useState(false)
  const [report, showReport] = useState<PlanReview>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false)
  const [notice, tell] = useState(''),
    [verified, check] = useState(false)
  const file = useRef<HTMLInputElement>(null),
    first = useRef<HTMLHeadingElement>(null)
  const templateFor = (kind: string) => templates.find((t) => t.kind === kind)!
  const pendingFor = (key: string) => list.find((op) => op.key === key)
  const current = search.trim().toLowerCase()
  const installedOnly = section === '已接入'
  const rows = templates.filter((t) =>
    current
      ? [
          t.title,
          t.about,
          t.section,
          t.kind,
          ...installed.filter((x) => x.kind === t.kind).map((x) => x.label),
        ]
          .join(' ')
          .toLowerCase()
          .includes(current)
      : installedOnly
        ? installed.some((x) => x.kind === t.kind)
        : t.section === section,
  )
  function insert(changes: Draft[], prior?: Draft) {
    const others = list.filter((op) => op !== prior)
    if (others.length + changes.length > 120) throw Error('每份方案最多包含 120 项变更。')
    if (new Set(changes.map((op) => op.key)).size !== changes.length)
      throw Error('请为不同资源设置不同编号。')
    for (const entry of changes) {
      if (others.some((op) => op.key === entry.key))
        throw Error('方案中已有同一项，请到待变更清单编辑。')
      if (entry.action === 'add' && installed.some((x) => x.key === entry.key))
        throw Error('此编号已经接入，请选择替换或使用其他编号。')
    }
    update([...others, ...changes])
    tell('已加入方案，待核对 ' + (others.length + changes.length) + ' 项。')
    fail('')
    showReport(undefined)
    check(false)
  }
  function begin(template: Template, installed?: Installed, draft?: Draft) {
    open({ template, installed, draft })
  }
  function remove(op: Draft) {
    update(list.filter((x) => x !== op))
    tell('已撤回变更。')
    showReport(undefined)
    check(false)
    fail('')
    if (list.length === 1) show(false)
  }
  function changeSection(section: string) {
    select(section)
    find('')
    tell('')
    fail('')
  }
  async function inspect() {
    if (busy || !list.length) return
    show(true)
    wait(true)
    fail('')
    tell('')
    check(false)
    showReport(undefined)
    requestAnimationFrame(() => first.current?.focus())
    try {
      showReport(await review(list))
    } catch (err) {
      fail(describe(err))
    } finally {
      wait(false)
    }
  }
  function download() {
    try {
      save(list)
      setExported(true)
      tell('方案已下载，请在部署主机核对后启用。')
      fail('')
    } catch (err) {
      fail(describe(err))
    }
  }
  async function importFile(file: File) {
    tell('')
    fail('')
    try {
      if (file.size > 262144) throw Error('方案文件不能超过 256 KiB。')
      const entries = restore(await file.text())
      insert(entries)
      tell('已导入 ' + entries.length + ' 项变更，请核对方案。')
    } catch (err) {
      fail(describe(err))
    }
  }
  useEffect(() => {
    if (!list.length || exported) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [list, exported])
  const reviewButton = (
    <button className="primary" disabled={busy || !list.length} onClick={inspect}>
      <CheckCheck size={16} />
      核对方案 <span>{list.length}</span>
    </button>
  )
  return (
    <div className="connections">
      <div className="connection-actions">
        {reviewing ? (
          <>
            <button
              className="outline"
              disabled={busy}
              onClick={() => {
                show(false)
                tell('')
                fail('')
              }}
            >
              <ArrowLeft size={15} />
              返回目录
            </button>
            <strong>变更核对 · {project}</strong>
          </>
        ) : (
          <>
            <label className="connection-search">
              <Search size={16} aria-hidden />
              <input
                type="search"
                aria-label="搜索接入项"
                placeholder="搜索渠道、部署方式或资源"
                value={search}
                onChange={(e) => find(e.target.value)}
              />
            </label>
            <span className="grow" />
            <input
              hidden
              ref={file}
              aria-label="选择接入方案"
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const input = e.target.files?.[0]
                if (input) void importFile(input)
                e.currentTarget.value = ''
              }}
            />
            <button className="outline" onClick={() => file.current?.click()}>
              <FileUp size={15} />
              导入方案
            </button>
            {reviewButton}
          </>
        )}
      </div>
      {error && (
        <div role="alert" className="connection-warning">
          {error}
        </div>
      )}
      {notice && !error && (
        <div className="connection-notice" role="status">
          <Check size={15} />
          {notice}
        </div>
      )}
      {!reviewing ? (
        <div className="connection-layout">
          <div role="navigation" className="connection-groups" aria-label="接入分类">
            {[...categories, { name: '已接入', icon: Layers }].map(({ name, icon: Icon }) => (
              <button
                key={name}
                aria-pressed={!current && section === name}
                onClick={() => changeSection(name)}
              >
                <Icon size={16} />
                {name}
                <span>
                  {name === '已接入'
                    ? installed.length
                    : templates.filter((t) => t.section === name).length}
                </span>
              </button>
            ))}
          </div>
          <section className="connection-catalog">
            <h2>
              {current ? '搜索结果' : section}
              <span>{rows.length} 类</span>
            </h2>
            {section === '发布与网关' && !current && extra?.(insert, list)}
            {rows.map((template) => {
              const Icon = template.icon ?? Webhook
              const existing = installed.filter((i) => i.kind === template.kind)
              const single = template.repeat ? undefined : existing[0]
              const staged = list.filter((op) => op.kind === template.kind)
              const badge = staged.length ? '待变更' : existing.length ? '已接入' : ''
              return (
                <article className="connection-line" key={template.kind}>
                  <div className="connection-row">
                    <span className="connection-symbol">
                      <Icon size={18} />
                    </span>
                    <div>
                      <div className="connection-name">
                        <strong>{template.title}</strong>
                        {badge && <small className={staged.length ? 'queued' : ''}>{badge}</small>}
                      </div>
                      <div className="connection-hint">{template.about}</div>
                    </div>
                    {(template.repeat || (!existing.length && !staged.length)) && (
                      <button
                        aria-label={'添加' + template.title}
                        className="outline small"
                        onClick={() => begin(template)}
                      >
                        <Plus size={14} />
                        添加
                      </button>
                    )}
                  </div>
                  {existing.map(
                    (item) =>
                      !pendingFor(item.key) && (
                        <div className="connection-edit" key={item.key}>
                          <span>{item.label}</span>
                          {item.kind !== 'security' && (
                            <button
                              className="link"
                              onClick={() =>
                                insert([
                                  { kind: item.kind, key: item.key, values: {}, action: 'remove' },
                                ])
                              }
                            >
                              移除
                            </button>
                          )}
                          <button className="link" onClick={() => begin(template, item)}>
                            替换
                          </button>
                        </div>
                      ),
                  )}
                  {staged.map((item) => (
                    <div className="connection-edit" key={item.key}>
                      <span>
                        {actions[item.action]} · {labelOf(template, item)}
                      </span>
                      <button className="link" onClick={() => remove(item)}>
                        撤回
                      </button>
                      {item.action !== 'remove' && (
                        <button
                          className="link"
                          onClick={() =>
                            begin(
                              template,
                              single ?? installed.find((e) => e.key === item.key),
                              item,
                            )
                          }
                        >
                          编辑
                        </button>
                      )}
                    </div>
                  ))}
                </article>
              )
            })}
            {!rows.length && (
              <div className="connection-empty">
                {current ? '没有匹配项，请换个关键词。' : '当前项目还没有接入。'}
              </div>
            )}
            <div className="connection-foot">
              <ShieldCheck size={16} />
              切换项目或刷新前请下载草稿。方案不含密钥，需在部署主机核对后启用。
            </div>
          </section>
        </div>
      ) : (
        <div className="connection-review">
          <h2 tabIndex={-1} ref={first}>
            待变更清单 <span>{list.length} 项</span>
          </h2>
          {list.map((op) => {
            const template = templateFor(op.kind)
            return (
              <article key={op.key}>
                <details>
                  <summary>
                    <ChevronDown size={15} />
                    <span className={op.action === 'remove' ? 'bad' : ''}>
                      {actions[op.action]}
                    </span>
                    <strong>{template.title}</strong>
                    {(template.repeat || op.action === 'remove') && (
                      <span>
                        {op.values.name || installed.find((i) => i.key === op.key)?.label || op.key}
                      </span>
                    )}
                  </summary>
                  <dl>
                    <div>
                      <dt>目标</dt>
                      <dd>{op.key}</dd>
                    </div>
                    {Object.entries(op.values).map(([name, value]) => (
                      <div key={name}>
                        <dt>{template.fields.find((f) => f.id === name)?.title ?? name}</dt>
                        <dd>{value === 'yes' ? '是' : value === 'no' ? '否' : value}</dd>
                      </div>
                    ))}
                  </dl>
                  {op.action !== 'remove' && (
                    <button
                      className="link"
                      disabled={busy}
                      onClick={() =>
                        begin(
                          template,
                          installed.find((e) => e.key === op.key),
                          op,
                        )
                      }
                    >
                      编辑变更
                    </button>
                  )}
                </details>
                <button
                  className="icon"
                  disabled={busy}
                  aria-label={'撤回' + labelOf(template, op)}
                  onClick={() => remove(op)}
                >
                  <Trash2 size={15} />
                </button>
              </article>
            )
          })}
          {busy ? (
            <div className="connection-empty" role="status">
              正在核对环境、检查项和凭据…
            </div>
          ) : !report ? (
            <button className="outline" onClick={inspect}>
              <RotateCcw size={15} />
              重新核对
            </button>
          ) : report.issues.length ? (
            <div role="alert" className="connection-warning">
              <strong>请先处理以下问题</strong>
              {report.issues.map((text, i) => (
                <div key={i}>{text}</div>
              ))}
            </div>
          ) : (
            <>
              <h2>
                凭据清单<span>{report.credentials.length} 份</span>
              </h2>
              {report.credentials.length ? (
                report.credentials.map((row) => (
                  <div key={row.name} className="connection-key">
                    <span>{row.purpose}</span>
                    <code>{row.name}</code>
                    <span>{sourceNames[row.source]}</span>
                  </div>
                ))
              ) : (
                <div className="connection-hint">本次变更不需要新增凭据。</div>
              )}
              <div className="connection-script">
                <code>{commands}</code>
                <button
                  className="icon"
                  aria-label="复制主机核对命令"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(commands)
                      tell('已复制命令。')
                    } catch {
                      fail('请手动复制命令。')
                    }
                  }}
                >
                  <Clipboard size={16} />
                </button>
              </div>
              <div className="connection-submit">
                <label className="connector-choice">
                  <input
                    type="checkbox"
                    checked={verified}
                    onChange={(e) => check(e.target.checked)}
                  />
                  我已核对变更范围与目标
                </label>
                <button className="primary" disabled={!verified} onClick={download}>
                  <Download size={15} />
                  下载接入方案
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {editor && (
        <Modal title={editor.template.title} close={() => open(undefined)}>
          <EditSheet
            editor={editor}
            prepare={prepare}
            close={() => open(undefined)}
            finish={(op) => {
              insert([op], editor.draft)
              open(undefined)
            }}
          />
        </Modal>
      )}
    </div>
  )
}
