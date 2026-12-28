import { personalApp } from './personal.ts'
import { useEffect, useRef, useState } from 'react'
import { Archive, ArchiveRestore, FolderPlus, Folders, Pencil, RefreshCw } from 'lucide-react'
import { HostError, type Host, type Profile } from './host.ts'
import { Sheet } from './ui.tsx'
import './projects.css'

type Props = {
  host: Host
  current: string
  defaultName?: string
  changed: (profile: Profile, select?: string) => void | Promise<void>
}
type Item = { id: string; name: string; revision: number; archived: boolean }
type List = { projects: Item[] }
type Intent =
  | { action: 'create'; name: string }
  | { action: 'rename'; id: string; name: string; revision: number }
  | { action: 'archive' | 'restore'; id: string; revision: number }
type Operation = { intent: Intent; key: string }

function NameForm({
  item,
  busy,
  cancel,
  submit,
}: {
  item?: Item
  busy: boolean
  cancel: () => void
  submit: (intent: Intent) => void
}) {
  const [value, setValue] = useState(item?.name ?? '')
  const name = value.trim()
  const len = Array.from(name).length
  const valid = len > 0 && len <= 120 && name !== item?.name
  return (
    <form
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && !busy)
          submit(
            item
              ? { action: 'rename', id: item.id, revision: item.revision, name }
              : { action: 'create', name },
          )
      }}
    >
      <label>
        <span className="row between">
          <strong>项目名称</strong>
          <small className={len > 120 ? 'danger' : ''}>{len} / 120</small>
        </span>
        <input
          required
          autoFocus
          maxLength={240}
          disabled={busy}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="例如 客户门户"
          aria-label="项目名称"
        />
      </label>
      <div className="row between wrap">
        <button type="button" disabled={busy} onClick={cancel}>
          取消
        </button>
        <button className="primary" disabled={busy || !valid}>
          {item ? '保存名称' : '创建并进入'}
        </button>
      </div>
    </form>
  )
}

function Panel({
  host,
  current,
  defaultName = '个人工作区',
  changed,
  close,
}: Props & { close: () => void }) {
  const [items, setItems] = useState<Item[]>()
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [message, notify] = useState('')
  const [editing, edit] = useState<Item | 'new'>()
  const [archiving, confirm] = useState<Item>()
  const [retry, remember] = useState<Operation>()
  const [committed, save] = useState<{ target?: string }>()
  const create = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    host.personalProjects<List>(undefined, controller.signal).then(
      (list) => {
        if (!controller.signal.aborted) setItems(list.projects)
      },
      () => {
        if (!controller.signal.aborted) warn('无法读取个人项目，请重试。')
      },
    )
    return () => controller.abort()
  }, [host])
  useEffect(() => {
    if (archiving) cancel.current?.focus()
  }, [archiving])

  function reset() {
    edit(undefined)
    confirm(undefined)
    notify('')
    warn('')
  }
  function dismiss() {
    reset()
    requestAnimationFrame(() =>
      (trigger.current?.isConnected ? trigger.current : create.current)?.focus(),
    )
  }
  function begin(button: HTMLButtonElement, item: Item | 'new', archive = false) {
    reset()
    trigger.current = button
    if (archive && item !== 'new') confirm(item)
    else edit(item)
  }
  // Reload only the profile after a committed write. Never create twice
  // when the response to the subsequent project list request is lost.
  async function sync(target?: string) {
    const [profile, list] = await Promise.all([host.me(), host.personalProjects<List>()])
    if (!profile.personalProjects) throw Error()
    const active = (id: string) => profile.projects.some((p) => p.id === id)
    const select = target && active(target) ? target : active(current) ? undefined : 'VO'
    setItems(list.projects)
    save(undefined)
    remember(undefined)
    reset()
    await changed(profile, select)
    if (select) close()
    else {
      notify('项目列表已更新。')
      requestAnimationFrame(() => create.current?.focus())
    }
  }
  async function refresh() {
    if (busy) return
    wait(true)
    try {
      await sync(committed?.target)
    } catch {
      warn(committed ? '操作已保存，请刷新项目列表。' : '无法刷新项目列表，请检查连接。')
    } finally {
      wait(false)
    }
  }
  async function write(op: Operation) {
    if (busy) return
    wait(true)
    warn('')
    notify('')
    const { intent, key } = op
    let received = false
    try {
      const result = await host.personalProjects<{ id: string }>(intent, undefined, key)
      received = true
      const target =
        intent.action === 'create' || intent.action === 'restore'
          ? result.id
          : intent.action === 'archive' && intent.id === current
            ? 'VO'
            : undefined
      save({ target })
      remember(undefined)
      reset()
      await sync(target)
    } catch (e) {
      if (received) warn('操作已保存，请刷新项目列表。')
      else if (!(e instanceof HostError) || e.status >= 500) {
        remember(op)
        warn('尚未收到确认。可使用同一回执重试，或刷新查看结果。')
      } else {
        remember(undefined)
        if (e.status === 409)
          warn(
            intent.action === 'archive'
              ? '项目有排队或执行中的任务，或状态已变化。请先处理任务并刷新。'
              : '名称与已有项目重复，或项目状态已变化。请核对名称并刷新。',
          )
        else if (e.status === 400) warn('请检查项目名称，移除控制字符并限制在 120 个字符内。')
        else warn(e.message)
      }
    } finally {
      wait(false)
    }
  }
  const submit = (intent: Intent) => void write({ intent, key: crypto.randomUUID() })
  const locked = busy || !!retry || !!committed
  return (
    <Sheet title="管理个人项目" close={close} busy={busy}>
      <div className="personal-projects">
        <div className="row between wrap">
          <div className="grow">
            <strong>{defaultName}</strong>
            <small>默认项目 · VO</small>
          </div>
          <button aria-label="刷新个人项目" onClick={() => void refresh()} disabled={busy}>
            <RefreshCw />
            刷新
          </button>
        </div>
        {!editing && (
          <button
            className="primary"
            ref={create}
            disabled={locked || !items}
            onClick={(e) => begin(e.currentTarget, 'new')}
          >
            <FolderPlus />
            创建项目
          </button>
        )}
        {editing && (
          <NameForm
            key={editing === 'new' ? 'new' : editing.id}
            item={editing === 'new' ? undefined : editing}
            busy={locked}
            cancel={dismiss}
            submit={submit}
          />
        )}
        <small>
          {personalApp
            ? '每个项目都有独立管家。切换项目不会转移授权，请在「本机智能体」中停用原项目后再启用。'
            : '每个项目都有独立管家和节点密钥。请另行配置执行节点，在桌面端的「本机工具」选择工作目录。'}
        </small>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {message && <small role="status">{message}</small>}
        {retry && (
          <button className="primary" disabled={busy} onClick={() => void write(retry)}>
            重试上次操作
          </button>
        )}
        {!items && !error && <small role="status">正在读取个人项目…</small>}
        {!items?.length && items && <small>还没有其他项目</small>}
        {[false, true].map((archived) => {
          const rows = items?.filter((p) => p.archived === archived)
          if (!rows?.length) return null
          return (
            <section key={String(archived)}>
              <h3>
                {archived ? '已归档' : '使用中'} · {rows.length}
              </h3>
              {rows.map((item) => (
                <article key={item.id}>
                  <div className="row between wrap">
                    <strong>{item.name}</strong>
                    {item.id === current && <small className="highlight">当前项目</small>}
                  </div>
                  {!personalApp && (
                    <details>
                      <summary>执行节点配置</summary>
                      <small>项目 ID</small>
                      <code>{item.id}</code>
                      <small>个人目录中的独立密钥文件</small>
                      <code>node.{item.id}.key</code>
                      <small>
                        仅供该项目的执行节点使用。请勿将其作为登录密钥，也不要放入工作目录。
                      </small>
                    </details>
                  )}
                  {item.archived ? (
                    <button
                      disabled={locked}
                      aria-label={'恢复并进入 ' + item.name}
                      onClick={() =>
                        submit({ action: 'restore', id: item.id, revision: item.revision })
                      }
                    >
                      <ArchiveRestore />
                      恢复并进入
                    </button>
                  ) : archiving?.id === item.id ? (
                    <>
                      <small>
                        {personalApp
                          ? '归档会停用该项目的智能体，并撤销此前的设备配对。'
                          : '归档将撤销该项目的设备配对。'}
                        历史和工作目录会保留。
                        {item.id === current ? '将返回默认项目。' : ''}
                      </small>
                      <div className="row between wrap">
                        <button ref={cancel} disabled={locked} onClick={dismiss}>
                          取消归档
                        </button>
                        <button
                          className="danger"
                          disabled={locked}
                          onClick={() =>
                            submit({ action: 'archive', id: item.id, revision: archiving.revision })
                          }
                        >
                          确认归档
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="row between wrap">
                      <button
                        aria-label={'重命名 ' + item.name}
                        disabled={locked || !!editing}
                        onClick={(e) => begin(e.currentTarget, item)}
                      >
                        <Pencil />
                        重命名
                      </button>
                      <button
                        aria-label={'归档 ' + item.name}
                        disabled={locked || !!editing}
                        onClick={(e) => begin(e.currentTarget, item, true)}
                      >
                        <Archive />
                        归档
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </section>
          )
        })}
      </div>
    </Sheet>
  )
}

export function PersonalProjects(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className="personal-project-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Folders />
        管理个人项目
      </button>
      {open && <Panel {...props} close={() => setOpen(false)} />}
    </>
  )
}
