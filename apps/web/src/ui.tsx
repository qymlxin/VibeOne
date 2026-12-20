import {
  useRef,
  useState,
  useEffect,
  type CSSProperties,
  type ReactNode,
  type FormEvent,
} from 'react'
import './form-frame.css'
import { OwnerChoice } from './owner-choice.tsx'
import { ownerLabels } from './owner-labels.ts'
import { useFormFocus } from './form-focus.ts'
import * as Dialog from '@radix-ui/react-dialog'
import {
  X,
  Menu,
  BookOpen,
  CircleDashed,
  CircleEllipsis,
  CircleDot,
  GitPullRequest,
  ShieldCheck,
  Rocket,
  Activity,
  CircleCheckBig,
  ChevronRight,
  ChevronLeft,
  Search,
  Inbox,
  LoaderCircle,
  AlertTriangle,
  type LucideIcon,
} from 'lucide-react'
import { coordinator, stages, type Stage } from '../../../packages/contracts/model.ts'
import type { Page } from '../../../packages/contracts/views.ts'
import { failure, useApp } from './api.ts'
import { stagesText, navLabels } from './labels.ts'
export type Close = { close: () => void }

export function Icon({
  icon: Symbol,
  label,
  onClick,
  active,
  disabled,
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={'icon ' + (active ? 'active' : '')}
      onClick={onClick}
    >
      <Symbol size={17} />
    </button>
  )
}
export function MemberName({
  id,
  avatarOnly = false,
  decorative = false,
}: {
  id: string
  avatarOnly?: boolean
  decorative?: boolean
}) {
  const { ws } = useApp(),
    idx = ws.members.findIndex((m) => m.id === id)
  const name = ownerLabels(ws.members).get(id) ?? id
  const color = ['#435da6', '#9b542b', '#1d786b', '#914971', '#6b5ca3', '#52708d'][
    Math.max(idx, 0) % 6
  ]
  const avatar = (
    <span
      className="avatar"
      title={name}
      role={avatarOnly && !decorative ? 'img' : undefined}
      aria-hidden={decorative || !avatarOnly}
      aria-label={avatarOnly && !decorative ? name : undefined}
      style={{ '--avatar': color } as CSSProperties}
    >
      {[...name][0]}
    </span>
  )
  return avatarOnly ? (
    avatar
  ) : (
    <span className="person">
      {avatar}
      <span>{name}</span>
    </span>
  )
}
export function Priority({ level }: { level: number }) {
  return (
    <span className={'priority p' + level}>
      <i />
      <i />
      <i /> P{level}
    </span>
  )
}
export function Status({ stage }: { stage: Stage }) {
  const index = stages.indexOf(stage)
  const Symbol = [
    CircleDashed,
    BookOpen,
    CircleEllipsis,
    CircleDot,
    GitPullRequest,
    ShieldCheck,
    Rocket,
    Activity,
    CircleCheckBig,
  ][index]!
  return (
    <span className={'status phase-' + index}>
      <Symbol size={14} />
      {stagesText[stage]}
    </span>
  )
}
export function MenuButton() {
  const { menu } = useApp()
  return (
    <span className="mobile">
      <Icon label="导航菜单" icon={Menu} onClick={menu} />
    </span>
  )
}
export function PageShell({
  children,
  action,
  subtitle,
}: {
  children: ReactNode
  action?: ReactNode
  subtitle?: string
}) {
  const { ws, current } = useApp()
  const name = navLabels[current.view]
  return (
    <main className="destination scroll" tabIndex={0}>
      <div className="crumb">
        <MenuButton />
        {ws.project.name}
        <ChevronRight size={14} />
        {name}
      </div>
      <div className="content">
        <div className="heading">
          <div>
            <h1>{name}</h1>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          {action}
        </div>
        {children}
      </div>
    </main>
  )
}
export function SearchBox({
  value,
  change,
  placeholder = '搜索标题或编号',
}: {
  value: string
  change: (q: string) => void
  placeholder?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !(
          e.target instanceof HTMLElement &&
          e.target.matches('input,textarea,select,[contenteditable=true]')
        ) &&
        !document.querySelector('[role=dialog]') &&
        input.current?.offsetWidth
      ) {
        e.preventDefault()
        input.current.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="search">
      <Search size={15} />
      <input
        ref={input}
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        maxLength={180}
        onKeyDown={(e) => {
          if (e.key === 'Escape') change('')
        }}
        onChange={(e) => change(e.target.value)}
      />
      {value ? (
        <Icon
          label="清空"
          icon={X}
          onClick={() => {
            change('')
            input.current?.focus()
          }}
        />
      ) : (
        <kbd>/</kbd>
      )}
    </div>
  )
}
export function Filters<K extends string>({
  options,
  value,
  change,
}: {
  options: Record<K, string>
  value: K
  change: (v: K) => void
}) {
  return (
    <div className="filters">
      {(Object.keys(options) as K[]).map((k) => (
        <button
          type="button"
          aria-pressed={value === k}
          className={value === k ? 'selected' : ''}
          key={k}
          onClick={() => change(k)}
        >
          {options[k]}
        </button>
      ))}
    </div>
  )
}
export function Pager({
  page,
  jump,
  size = 40,
}: {
  page?: Page<unknown>
  jump: (offset: number) => void
  size?: number
}) {
  if (!page || page.total <= size) return null
  return (
    <div className="pager">
      <Icon
        label="上一页"
        disabled={!page.offset}
        icon={ChevronLeft}
        onClick={() => jump(Math.max(0, page.offset - size))}
      />
      <small>
        {page.offset + 1}–{page.offset + page.items.length} / {page.total}
      </small>
      <Icon
        label="下一页"
        icon={ChevronRight}
        disabled={page.offset + size >= page.total}
        onClick={() => jump(page.offset + size)}
      />
    </div>
  )
}
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={24} />
      <div>{children}</div>
      {action}
    </div>
  )
}
export function Waiting({ error, retry }: { error?: unknown; retry?: () => void }) {
  return (
    <div className="empty" role={error ? 'alert' : 'status'}>
      {error ? <AlertTriangle size={20} /> : <LoaderCircle className="spin" size={19} />}
      {error ? failure(error) : '正在加载…'}
      {error && retry ? (
        <button className="outline small" onClick={retry}>
          重新加载
        </button>
      ) : null}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  busy = false,
  wide = false,
  focusAfterClose,
}: Close & {
  title: string
  children: ReactNode
  busy?: boolean
  wide?: boolean
  // Return false when the destination view will place focus after its data is ready.
  focusAfterClose?: () => HTMLElement | null | undefined | false
}) {
  const origin = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  )
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="backdrop" />
        <Dialog.Content
          aria-describedby={undefined}
          className={'dialog' + (wide ? ' dialog-wide' : '')}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            const target = focusAfterClose?.() ?? origin.current
            if (target) target.focus()
          }}
        >
          <div className="row">
            <Dialog.Title>{title}</Dialog.Title>
            <Icon disabled={busy} icon={X} label="关闭" onClick={close} />
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export const value = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
export const lines = (form: FormData, key: string) =>
  value(form, key)
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter(Boolean)
interface FormProps extends Close {
  back?: () => void
  focusAfterClose?: () => HTMLElement | null | undefined
  title: string
  submit: string
  children: ReactNode
  send: (data: FormData, action: string, key: string) => Promise<unknown>
  secondary?: string
  danger?: boolean
  disabled?: boolean
  wide?: boolean
  success?: string
}
export function Form({
  title,
  close,
  submit,
  children,
  send,
  secondary,
  danger,
  disabled,
  wide,
  success,
  back,
  focusAfterClose,
}: FormProps) {
  const { notify } = useApp()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const lock = useRef(false)
  const fields = useFormFocus(error)
  const last = useRef({ input: '', key: '' })
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || lock.current) return
    const form = new FormData(event.currentTarget)
    const action =
      ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value ?? 'save'
    const input = JSON.stringify([action, ...form.entries()])
    if (last.current.input !== input) last.current = { input, key: crypto.randomUUID() }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await send(form, action, last.current.key)
      close()
      if (success) notify(success)
    } catch (err) {
      setError(failure(err))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <Modal title={title} close={close} busy={busy} wide={wide} focusAfterClose={focusAfterClose}>
      <form
        className="form-frame"
        onSubmit={save}
        onChange={() => {
          if (error) setError('')
        }}
      >
        <div className="form-fields" ref={fields}>
          <fieldset disabled={busy}>{children}</fieldset>
          {error && (
            <p className="error" role="alert" data-submit-error tabIndex={-1}>
              {error}
            </p>
          )}
        </div>
        <footer className="actions">
          <button type="button" className="outline" onClick={back ?? close} disabled={busy}>
            {back ? '返回' : '取消'}
          </button>
          <span className="grow" />
          <button
            className={'primary' + (danger ? ' danger' : '')}
            disabled={busy || disabled}
            type="submit"
            value="save"
          >
            {busy && <LoaderCircle className="spin" size={15} />}
            {submit}
          </button>
          {secondary && (
            <button
              className="outline return"
              type="submit"
              disabled={busy || disabled}
              value="back"
            >
              {secondary}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}
export function MemberSelect({
  selected,
  name = 'owner',
  label = '负责人',
}: {
  selected?: string
  name?: string
  label?: string
}) {
  const { ws } = useApp()
  const candidates = ws.members.filter(coordinator)
  const [id, choose] = useState(selected ?? ws.member.id)
  return (
    <label>
      {label}
      <OwnerChoice
        members={ws.members}
        choices={candidates}
        label={label}
        name={name}
        selected={id}
        choose={choose}
        missing="原负责人已不可用，请重新选择"
      />
    </label>
  )
}
