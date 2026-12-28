import { useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Pin } from 'lucide-react'
import { useDevicePreference } from './device-pref.ts'
import type { Agent, Profile, Session } from './host.ts'

type Entry = { key: string; label: string; pinned: boolean }
const limit = 1000
const valid = (label: string) =>
  Array.from(label).length <= 24 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(label)

function decode(input: unknown): Entry[] {
  const items = new Map<string, Entry>()
  if (Array.isArray(input))
    for (const item of input.slice(0, limit)) {
      if (
        typeof item?.key !== 'string' ||
        !/^[as]:.{1,160}$/u.test(item.key) ||
        typeof item.label !== 'string' ||
        !valid(item.label)
      )
        continue
      items.set(item.key, {
        key: item.key,
        label: item.label.trim(),
        pinned: item.key.startsWith('a:') && item.pinned === true,
      })
    }
  return [...items.values()]
}
export function useOrganization(profile: Profile, pid: string) {
  const key = 'vo:organization:1:' + JSON.stringify([profile.host, profile.user.id, pid])
  const { value, save, temporary } = useDevicePreference(key, decode)
  const entries = useMemo(() => new Map(value.map((v) => [v.key, v])), [value])
  return {
    entries,
    temporary,
    update(entry: Entry) {
      const next = value.filter((v) => v.key !== entry.key)
      if (entry.label || entry.pinned) next.push(entry)
      return save(next)
    },
  }
}
export type Organization = ReturnType<typeof useOrganization>

function Section({
  label,
  count,
  children,
}: {
  label: string
  count: number
  children: ReactNode
}) {
  const [open, set] = useState(true)
  return (
    <section aria-label={'分组 ' + label}>
      <h4>
        <button className="grow" aria-expanded={open} onClick={() => set(!open)} title={label}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <span className="cut">{label}</span>
        </button>
        <span>{count}</span>
      </h4>
      {open && children}
    </section>
  )
}

export function organized<T extends Agent | Session>(rows: T[], settings: Organization) {
  const pinned: T[] = [],
    other: T[] = [],
    groups = new Map<string, T[]>()
  for (const row of rows) {
    const session = 'title' in row
    const entry = settings.entries.get((session ? 's:' : 'a:') + row.id)
    if (session ? row.pinned : entry?.pinned) pinned.push(row)
    else if (entry?.label) {
      if (!groups.has(entry.label)) groups.set(entry.label, [])
      groups.get(entry.label)!.push(row)
    } else other.push(row)
  }
  return { pinned, other, groups }
}

export function DisplayList<T extends Agent | Session>({
  people = false,
  items,
  render,
}: {
  people?: boolean
  items: ReturnType<typeof organized<T>>
  render: (item: T) => ReactNode
}) {
  const { pinned, other, groups } = items
  const name = people ? '置顶成员' : '置顶对话'
  const rest = people ? '其他成员' : '最近对话'
  return (
    <>
      {!!pinned.length && (
        <section aria-label={name}>
          <h4>
            <Pin size={13} />
            {people ? name : '置顶'} <span>{pinned.length}</span>
          </h4>
          {pinned.map(render)}
        </section>
      )}
      {[...groups].map(([label, rows]) => (
        <Section key={label} label={label} count={rows.length}>
          {rows.map(render)}
        </Section>
      ))}
      {!!other.length &&
        (people && !groups.size && !pinned.length ? (
          other.map(render)
        ) : (
          <section aria-label={rest}>
            <h4>
              {rest} <span>{other.length}</span>
            </h4>
            {other.map(render)}
          </section>
        ))}
    </>
  )
}
export function Organize({
  who,
  settings,
  agents,
  sessions,
  done,
}: {
  who?: Agent | Session
  settings: Organization
  agents: Agent[]
  sessions: Session[]
  done: (saved: boolean, id: string) => void
}) {
  if (!who) return <p role="alert">内容已不可用，请刷新列表。</p>
  const member = 'name' in who
  const id = (member ? 'a:' : 's:') + who.id
  const allowed = new Set([...agents.map((a) => 'a:' + a.id), ...sessions.map((s) => 's:' + s.id)])
  const labels = new Set(
    [...settings.entries.values()].filter((v) => allowed.has(v.key) && v.label).map((v) => v.label),
  )
  return (
    <GroupForm
      key={id}
      id={id}
      member={member}
      title={member ? who.name : who.title}
      settings={settings}
      labels={labels}
      done={done}
    />
  )
}
function GroupForm({
  id,
  member,
  title,
  settings,
  labels,
  done,
}: {
  id: string
  member: boolean
  title: string
  settings: Organization
  labels: Set<string>
  done: (saved: boolean, id: string) => void
}) {
  const entry = settings.entries.get(id)
  const [label, set] = useState(entry?.label ?? '')
  const [pinned, pin] = useState(entry?.pinned ?? false)
  const full = !entry && settings.entries.size >= limit
  return (
    <>
      <strong className="cut">{title}</strong>
      {member && (
        <label className="row">
          <input type="checkbox" checked={pinned} onChange={(e) => pin(e.target.checked)} />
          在本机置顶
        </label>
      )}
      <label>
        展示分组
        <input
          data-initial-focus
          placeholder="留空以移出分组"
          value={label}
          maxLength={48}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {!!labels.size && (
        <label>
          复用分组
          <select value={labels.has(label) ? label : ''} onChange={(e) => set(e.target.value)}>
            <option value="">无分组</option>
            {[...labels].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
      )}
      {label && <button onClick={() => set('')}>移出分组</button>}
      {!valid(label) && <small role="alert">限 24 个字符，不支持控制字符。</small>}
      {full && <small role="alert">已达本机整理上限，请先移除其他条目。</small>}
      <small>仅调整本机列表，不改变权限、收件人或执行顺序。置顶优先于分组。</small>
      {settings.temporary && <small role="status">存储不可用，整理仅在当前窗口生效。</small>}
      <button
        className="primary"
        disabled={full || !valid(label)}
        onClick={() => done(settings.update({ key: id, pinned, label: label.trim() }), id)}
      >
        保存整理
      </button>
    </>
  )
}
