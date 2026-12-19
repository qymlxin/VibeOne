import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ChevronRight, Download, FileCheck2, History, Upload } from 'lucide-react'
import {
  checks,
  decisions,
  identifier,
  digestPattern,
  maximumEntries,
  summary,
  type Build,
  type Check,
  type Decision,
  type Outcome,
  type RecordBook,
} from '../../packages/contracts/handover.ts'
import { areas, checkText, outcomeText } from './handover-copy.ts'
import './handover.css'

type Props = {
  release?: Build
  practice?: boolean
  read: (file: File, scope: RecordBook) => Promise<RecordBook>
  download: (data: RecordBook, mode: 'full' | 'open') => void
}
type Filter = 'all' | Decision
const display = (at: string) => at.slice(0, 19).replace('T', ' ') + ' UTC'
function Status({ state }: { state: Decision }) {
  return (
    <span className="oa-status" data-result={state}>
      {outcomeText[state]}
    </span>
  )
}
function releaseText(build: Build) {
  return (
    'v' + build.version + ' · ' + (build.image ? 'Linux / ' + build.image.architecture : '仅源码')
  )
}
function Ledger({ entries }: { entries: Outcome[] }) {
  if (!entries.length) return null
  return (
    <details className="oa-history" open>
      <summary>
        <History size={14} />
        核验记录 · {entries.length}
      </summary>
      {entries.toReversed().map((entry, i) => (
        <article key={entries.length - i}>
          <div className="oa-row">
            <Status state={entry.result} />
            <time>{display(entry.at)}</time>
          </div>
          <p>
            核验人 {entry.reviewer} · 证据 {entry.evidence}
          </p>
          {entry.owner && (
            <p>
              跟进 {entry.owner} · {entry.due} UTC 截止
            </p>
          )}
          {entry.reason && <p>{entry.reason}</p>}
        </article>
      ))}
    </details>
  )
}
const inputProps = { autoComplete: 'off', maxLength: 48, spellCheck: false }
function err(form: HTMLFormElement, field: string) {
  const el = form.elements.namedItem(field)
  if (el instanceof HTMLElement) el.focus()
}
const strings = (f: HTMLFormElement) => {
  const data = new FormData(f)
  return (key: string) => String(data.get(key) ?? '').trim()
}
const invalidCode = '请填写 1 到 48 位代号，以字母或数字开头，可含短横线、下划线或点。'

export function Handover({ release, practice = false, read, download }: Props) {
  const [book, update] = useState<RecordBook>()
  const [candidate, stage] = useState<RecordBook>()
  const [outcome, decide] = useState<Decision>()
  const [focused, select] = useState<Check>()
  const [filter, apply] = useState<Filter>('all')
  const [error, warn] = useState('')
  const [info, tell] = useState('')
  const [busy, loading] = useState(false)
  const [saved, exported] = useState(0)
  const [changed, edit] = useState(false)
  const [confirm, ask] = useState<'undo' | 'reset'>()
  const [turn, reset] = useState(0)
  const [scopeError, invalid] = useState('')
  const [environment, identify] = useState('')
  const [fingerprint, pin] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const top = useRef<HTMLHeadingElement>(null)
  const detail = useRef<HTMLHeadingElement>(null)
  const left = useRef<HTMLDivElement>(null)
  const task = useRef(0)
  const unsaved = !!book && saved < book.entries.length
  useEffect(() => {
    if (!changed && !unsaved) return
    const leave = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', leave)
    return () => window.removeEventListener('beforeunload', leave)
  }, [changed, unsaved])
  useEffect(
    () => () => {
      task.current++
    },
    [],
  )
  if (!release)
    return (
      <section className="oa-page">
        <h1>现场验收</h1>
        <p className="oa-info">
          当前页面没有可用的发行标识。请先独立核验交付包，再打开包内的
          install.html。部署配置仍然可用。
        </p>
      </section>
    )
  const build = release
  function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = e.currentTarget
    const code = environment.trim()
    const sha = fingerprint.trim()
    if (!identifier.test(code)) {
      invalid(invalidCode)
      err(f, 'environment')
      return
    }
    if (!digestPattern.test(sha)) {
      invalid('请输入另行核实的 64 位小写 SHA-256 指纹。')
      err(f, 'fingerprint')
      return
    }
    invalid('')
    update({
      format: 'io.vibeone.acceptance.v1',
      environment: code,
      fingerprint: sha,
      release: build,
      entries: [],
    })
    requestAnimationFrame(() => top.current?.focus())
  }
  const history = book?.entries ?? []
  const current = summary(history)
  const count = (id: Filter) => (id === 'all' ? checks.length : current.counts[id])
  const visible = (id: Check) => filter === 'all' || current.status(id) === filter
  const lock = busy || changed || !!candidate || !!confirm
  const remaining = count('blocked') + count('pending')
  function notify(text = '') {
    warn('')
    tell(text)
  }
  function clear() {
    edit(false)
    decide(undefined)
    ask(undefined)
    reset((n) => n + 1)
  }
  function swap(id?: Check) {
    if (lock) return
    const prev = focused
    notify()
    select(id)
    clear()
    requestAnimationFrame(() => {
      if (id) detail.current?.focus()
      else
        (
          left.current?.querySelector<HTMLButtonElement>('[data-check="' + prev + '"]') ??
          top.current
        )?.focus()
    })
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!book || !focused || busy || candidate || confirm || history.length >= maximumEntries)
      return
    const f = e.currentTarget,
      text = strings(f)
    const reviewer = text('reviewer'),
      evidence = text('evidence'),
      owner = text('owner'),
      due = text('due'),
      reason = text('reason')
    const invalidField = (name: string, message: string) => {
      warn(message)
      err(f, name)
    }
    if (!outcome) {
      edit(true)
      return invalidField('result', '请先选择本次结论。')
    }
    if (!identifier.test(reviewer)) return invalidField('reviewer', invalidCode)
    if (!identifier.test(evidence)) return invalidField('evidence', '证据编号无效。' + invalidCode)
    if (outcome === 'blocked') {
      if (!identifier.test(owner)) return invalidField('owner', '请填写跟进人代号。' + invalidCode)
      if (!/^\d{4}-\d\d-\d\d$/.test(due) || !Number.isFinite(Date.parse(due)))
        return invalidField('due', '请设置有效的 UTC 截止日。')
    }
    if (outcome !== 'passed' && !reason) return invalidField('reason', '请简述本次结论的原因。')
    if (reason && (/[\u0000-\u001f\u007f]/.test(reason) || reason.length > 180))
      return invalidField('reason', '请使用 180 字以内的单行说明。')
    const entry: Outcome = {
      check: focused,
      result: outcome,
      at: new Date().toISOString(),
      reviewer,
      evidence,
      ...(reason ? { reason } : {}),
      ...(outcome === 'blocked' ? { owner, due } : {}),
    }
    update({ ...book, entries: [...history, entry] })
    const leftToReview = checks.find(
      (id) => id !== focused && current.status(id) === 'pending' && visible(id),
    )
    const next = leftToReview ?? checks.find((id) => id !== focused && visible(id))
    clear()
    if (filter !== 'all' && filter !== outcome) select(next)
    notify('已在本页记录「' + checkText[focused][0] + '」的结果，请下载完整记录保存。')
    requestAnimationFrame(() => (detail.current ?? top.current)?.focus())
  }
  async function resume(source: File) {
    if (!book || lock) return
    notify()
    loading(true)
    const seq = ++task.current
    try {
      const copy = await read(source, book)
      if (seq === task.current) stage(copy)
    } catch {
      if (seq === task.current)
        warn(
          '不能续填。请核对文件内容、环境、发行版本与独立指纹，使用下载的完整记录。原内容已保留。',
        )
    } finally {
      if (seq === task.current) loading(false)
    }
  }
  function output(mode: 'open' | 'full') {
    if (!book || lock) return
    try {
      download(book, mode)
      if (mode === 'full') exported(history.length)
      notify(
        mode === 'full'
          ? '已请求下载，请确认文件已保存在交付目录之外。'
          : '已请求下载未结清单。清单不含说明或证据，续填请使用完整记录。',
      )
    } catch {
      warn('无法生成文件，请核对浏览器下载权限。')
    }
  }
  const caption = (
    <details className="oa-build">
      <summary>{releaseText(release)} · 核对发行标识</summary>
      <p>Git 提交</p>
      <code>{release.revision}</code>
      {release.image && (
        <>
          <p>镜像 ID</p>
          <code>{release.image.id}</code>
        </>
      )}
      {book && (
        <>
          <p>SHA256SUMS 指纹</p>
          <code>{book.fingerprint}</code>
        </>
      )}
    </details>
  )
  return (
    <section className="oa-page">
      <div className="oa-top">
        <div>
          <h1 tabIndex={-1} ref={top}>
            现场验收{book && <span>{book.environment}</span>}
          </h1>
          {caption}
        </div>
        {book && (
          <div className="oa-actions">
            <input
              type="file"
              ref={file}
              hidden
              accept=".json,application/json"
              aria-label="选择完整验收记录"
              disabled={lock}
              onChange={(e) => {
                const source = e.currentTarget.files?.[0]
                e.currentTarget.value = ''
                if (source) void resume(source)
              }}
            />
            <button
              type="button"
              className="outline"
              disabled={lock}
              onClick={() => file.current?.click()}
            >
              <Upload size={15} />
              {busy ? '正在核对' : '续填记录'}
            </button>
            <button
              type="button"
              className="outline"
              disabled={lock || !remaining}
              onClick={() => output('open')}
            >
              导出未结清单
            </button>
            <button
              type="button"
              className="primary"
              disabled={lock}
              onClick={() => output('full')}
            >
              <Download size={15} />
              下载完整记录
            </button>
          </div>
        )}
      </div>
      {practice && <p className="oa-warning">原型演练 · 仅使用虚构数据，文件不可用于客户验收。</p>}
      {!book ? (
        <div className="oa-intro">
          <form onSubmit={start} noValidate>
            <h2>绑定验收环境</h2>
            <p>先独立核验发行包。新建和续填都需要相同的环境代号与指纹。</p>
            <label>
              环境代号
              <input
                {...inputProps}
                name="environment"
                value={environment}
                placeholder="SHOP-PRE"
                onChange={(e) => identify(e.target.value)}
              />
            </label>
            <label>
              SHA256SUMS 指纹
              <input
                {...inputProps}
                maxLength={65}
                name="fingerprint"
                value={fingerprint}
                placeholder="64 位小写 SHA-256"
                onChange={(e) => pin(e.target.value)}
              />
            </label>
            {scopeError && <p role="alert">{scopeError}</p>}
            <div className="oa-actions">
              <button className="primary" type="submit">
                进入验收
                <ChevronRight size={15} />
              </button>
              {practice && (
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    identify('SHOP-PRE')
                    pin('a'.repeat(64))
                    invalid('')
                  }}
                >
                  填写演练参数
                </button>
              )}
            </div>
          </form>
          <aside>
            <FileCheck2 size={22} />
            <h2>每个环境一份记录</h2>
            <p>
              依据合同逐项核验来源、身份、需求流转、编码、部署和恢复。仅记录内部代号和证据编号，不填密钥、个人资料或原始日志。
            </p>
            <p>内容只在本页内存中。关闭或刷新前，请下载完整记录到交付包以外的私有目录。</p>
            <p>记录可编辑，不能代替发行核验、签名或上线批准。</p>
          </aside>
        </div>
      ) : (
        <>
          <div className="oa-row oa-notes">
            <p>
              {practice ? '演练记录' : '未签名记录'} ·{' '}
              {unsaved ? '有更新待下载' : '请在关闭前下载确认'} ·{' '}
              {remaining ? '未结 ' + remaining + ' 项' : '清单已处理，仍需独立复核并批准上线'}
            </p>
            <button
              type="button"
              className="link"
              disabled={lock}
              onClick={() => {
                ask('reset')
                notify()
              }}
            >
              更换环境
            </button>
          </div>
          {candidate && (
            <div className="oa-confirm" role="group" aria-label="核对续填记录">
              <strong>载入 {candidate.entries.length} 条记录并替换本页内容？</strong>
              <p>
                已匹配环境与发行标识。外部文件可能经过编辑，请独立核对来源。当前 {history.length}{' '}
                条记录不会自动合并。
              </p>
              <div className="oa-actions">
                <button className="outline" onClick={() => stage(undefined)}>
                  保留当前记录
                </button>
                <button
                  className="primary"
                  onClick={() => {
                    update(candidate)
                    exported(candidate.entries.length)
                    stage(undefined)
                    select(undefined)
                    apply('all')
                    clear()
                    notify('已载入记录，请核对证据。')
                    top.current?.focus()
                  }}
                >
                  确认载入
                </button>
              </div>
            </div>
          )}
          {confirm === 'reset' && (
            <div className="oa-confirm">
              <strong>更换环境将清空本页全部记录，已下载的文件不受影响。</strong>
              <div className="oa-actions">
                <button className="outline" onClick={() => ask(undefined)}>
                  继续验收
                </button>
                <button
                  className="outline"
                  onClick={() => {
                    ask(undefined)
                    update(undefined)
                    exported(0)
                    identify('')
                    pin('')
                    clear()
                    select(undefined)
                    apply('all')
                    notify()
                    top.current?.focus()
                  }}
                >
                  清空并更换环境
                </button>
              </div>
            </div>
          )}
          <div role="status" className="oa-message">
            {info}
          </div>
          {error && !changed && <p role="alert">{error}</p>}
          <div className="oa-split" data-detail={!!focused}>
            <div className="oa-choices" ref={left}>
              <div className="oa-filters" role="group" aria-label="筛选验收结果">
                {(['all', ...decisions] as Filter[]).map((id) => (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={filter === id}
                    disabled={lock}
                    onClick={() => {
                      apply(id)
                      select(undefined)
                      notify()
                      clear()
                    }}
                  >
                    {id === 'all' ? '全部' : outcomeText[id]} <b>{count(id)}</b>
                  </button>
                ))}
              </div>
              {!count(filter) && <p className="oa-info">此分类暂无验收项。</p>}
              {areas.map(
                ([name, ids]) =>
                  ids.some(visible) && (
                    <section key={name}>
                      <h3>{name}</h3>
                      {ids.filter(visible).map((id) => (
                        <button
                          key={id}
                          type="button"
                          disabled={lock}
                          data-check={id}
                          aria-current={id === focused ? 'true' : undefined}
                          className="oa-select"
                          onClick={() => swap(id)}
                        >
                          <span>{checkText[id][0]}</span>
                          <Status state={current.status(id)} />
                          <ChevronRight size={14} aria-hidden />
                        </button>
                      ))}
                    </section>
                  ),
              )}
            </div>
            {focused ? (
              <div className="oa-panel">
                <button className="oa-return" type="button" disabled={lock} onClick={() => swap()}>
                  <ArrowLeft size={15} />
                  返回清单
                </button>
                <div className="oa-row">
                  <h2 ref={detail} tabIndex={-1}>
                    {checkText[focused][0]}
                  </h2>
                  <Status state={current.status(focused)} />
                </div>
                <p>{checkText[focused][1]}</p>
                <p className="oa-guide">源码内指南 · {checkText[focused][2]}</p>
                {history.length >= maximumEntries ? (
                  <p className="oa-warning">已达到 {maximumEntries} 条记录上限。请下载归档。</p>
                ) : (
                  <form
                    key={focused + '-' + turn}
                    inert={!!candidate || confirm === 'reset' || busy}
                    onSubmit={save}
                    noValidate
                    onChange={() => {
                      edit(true)
                      notify()
                      ask(undefined)
                    }}
                  >
                    <label>
                      本次结论
                      <select
                        name="result"
                        value={outcome ?? ''}
                        onChange={(e) =>
                          decide((e.target.value || undefined) as Decision | undefined)
                        }
                      >
                        <option value="">请选择核验结果</option>
                        {decisions
                          .filter(
                            (key) => key !== 'pending' || current.status(focused) !== 'pending',
                          )
                          .map((key) => (
                            <option key={key} value={key}>
                              {key === 'pending' ? '重新待验' : outcomeText[key]}
                            </option>
                          ))}
                      </select>
                    </label>
                    <div className="oa-pair">
                      <label>
                        核验人代号
                        <input {...inputProps} name="reviewer" placeholder="QA-1" />
                      </label>
                      <label>
                        证据编号
                        <input {...inputProps} name="evidence" placeholder="CHECK-35" />
                      </label>
                    </div>
                    {outcome === 'blocked' && (
                      <div className="oa-pair">
                        <label>
                          跟进人代号
                          <input {...inputProps} name="owner" placeholder="OPS-2" />
                        </label>
                        <label>
                          截止日（UTC）
                          <input type="date" name="due" min="0001-01-01" max="9999-12-31" />
                        </label>
                      </div>
                    )}
                    <label>
                      {outcome === 'passed' ? '核验说明（可选）' : '原因'}
                      <input
                        autoComplete="off"
                        name="reason"
                        maxLength={180}
                        placeholder="仅写简要结论，不填密钥或个人信息"
                      />
                    </label>
                    <p className="oa-guide">
                      {changed
                        ? '请先记录或放弃本次编辑，再切换项目或下载。'
                        : '保存时记录本机 UTC 时间。原结论会保留。'}
                    </p>
                    {error && changed && <p role="alert">{error}</p>}
                    {confirm === 'undo' ? (
                      <div className="oa-confirm">
                        <strong>放弃未记录的编辑？</strong>
                        <div className="oa-actions">
                          <button type="button" className="outline" onClick={() => ask(undefined)}>
                            继续编辑
                          </button>
                          <button
                            type="button"
                            className="outline"
                            onClick={() => {
                              clear()
                              notify()
                              detail.current?.focus()
                            }}
                          >
                            确认放弃
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="oa-actions">
                        <button
                          className="primary"
                          type="submit"
                          disabled={busy || !!candidate || !!confirm}
                        >
                          记录结果
                        </button>
                        {changed && (
                          <button
                            type="button"
                            className="outline"
                            onClick={() => {
                              ask('undo')
                              notify()
                            }}
                          >
                            放弃编辑
                          </button>
                        )}
                      </div>
                    )}
                  </form>
                )}
                <Ledger entries={history.filter((e) => e.check === focused)} />
              </div>
            ) : (
              <div className="oa-panel oa-prompt">
                <FileCheck2 size={24} />
                <h2>选择一项开始核验</h2>
                <p>
                  按约定范围逐条记录。阻塞项需指定跟进人和期限，约定排除需提供依据。只使用内部代号，不填写个人信息。
                </p>
                {remaining > 0 && (
                  <button
                    type="button"
                    className="outline"
                    disabled={lock}
                    onClick={() => {
                      const next =
                        checks.find((c) => current.status(c) === 'blocked') ??
                        checks.find((c) => current.status(c) === 'pending')
                      apply('all')
                      swap(next)
                    }}
                  >
                    {count('blocked') ? '处理阻塞项' : '核对下一项'}
                    <ChevronRight size={15} />
                  </button>
                )}
              </div>
            )}
          </div>
          <p className="oa-foot">
            仅本页暂存 · {history.length} / {maximumEntries} 条核验记录 ·
            导出的完整记录可被编辑，须另行核实。未结清单不含原因、核验人和证据编号。
          </p>
        </>
      )}
    </section>
  )
}
