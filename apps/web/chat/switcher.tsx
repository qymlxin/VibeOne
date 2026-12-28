import { useEffect, useRef } from 'react'
import { Check, Pin, PinOff } from 'lucide-react'
import { tint } from './avatar.tsx'
import { useDevicePreference } from './device-pref.ts'
import { type Profile, type Project, match } from './host.ts'
import './switcher.css'

const tones = ['#2358b6', '#057968', '#9d4b13', '#8743b2', '#b22a56']
export function Monogram({ project }: { project: Project }) {
  const text = project.name.replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  const words = text.split(/[\s_-]+/u).filter(Boolean)
  const letters =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((w) => Array.from(w)[0])
          .join('')
      : text
  return (
    <b
      className="vo-monogram"
      aria-hidden="true"
      style={{ background: tones[tint(project.id) % tones.length] }}
    >
      {Array.from(letters.toUpperCase()).slice(0, 2).join('')}
    </b>
  )
}

function ids(input: unknown, max: number): string[] {
  if (!Array.isArray(input)) return []
  return [
    ...new Set(input.filter((v): v is string => typeof v === 'string' && !!v && v.length <= 160)),
  ].slice(0, max)
}
function decode(input: unknown) {
  const data = input && typeof input === 'object' ? input : {}
  return {
    pins: ids('pins' in data && data.pins, 256),
    visits: ids('visits' in data && data.visits, 7),
  }
}
export function useProjectOrder(profile: Profile, current: string) {
  const key = 'vo:projects:1:' + JSON.stringify([profile.host, profile.user.id])
  const { value, save, temporary } = useDevicePreference(key, decode)
  const seen = useRef('')
  useEffect(() => {
    // A change from another tab must not count as another visit here.
    if (seen.current === current) return
    seen.current = current
    if (value.visits[0] !== current)
      save({
        ...value,
        visits: [current, ...value.visits.filter((id) => id !== current)].slice(0, 7),
      })
  }, [current, save, value])
  return {
    ...value,
    temporary,
    toggle(id: string) {
      const pins = value.pins.filter((k) => k !== id)
      if (pins.length === value.pins.length) pins.unshift(id)
      save({ ...value, pins: pins.slice(0, 256) })
    },
  }
}

export function ProjectRows({
  projects,
  current,
  order,
  query,
  open,
}: {
  projects: Project[]
  current: string
  order: ReturnType<typeof useProjectOrder>
  query: string
  open: (id: string) => void
}) {
  const rows = new Map(
    projects.filter((p) => match(p.name + ' ' + p.id, query)).map((p) => [p.id, p]),
  )
  const triggers = useRef(new Map<string, HTMLButtonElement>())
  function group(title: string, keys: string[], pinned = false) {
    const items: Project[] = []
    for (const id of keys) {
      const project = rows.get(id)
      if (project) {
        items.push(project)
        rows.delete(id)
      }
    }
    if (!items.length) return null
    return (
      <section className="vo-project-rows" aria-label={title}>
        <h4>{title}</h4>
        {items.map((p) => (
          <div key={p.id} className="row">
            <button
              className="grow"
              onClick={() => open(p.id)}
              aria-current={p.id === current ? 'page' : undefined}
            >
              <Monogram project={p} />
              <span className="grow cut">{p.name}</span>
              <small className="cut" title={p.id}>
                {p.id}
              </small>
              {p.id === current && <Check />}
            </button>
            <button
              ref={(node) => {
                if (node) triggers.current.set(p.id, node)
                else triggers.current.delete(p.id)
              }}
              className="icon"
              title={pinned ? '取消置顶' : '在本机置顶'}
              aria-label={'置顶项目 ' + p.name}
              aria-pressed={pinned}
              onClick={() => {
                order.toggle(p.id)
                requestAnimationFrame(() => triggers.current.get(p.id)?.focus())
              }}
            >
              {pinned ? <PinOff /> : <Pin />}
            </button>
          </div>
        ))}
      </section>
    )
  }
  return (
    <>
      {order.temporary && <small role="status">存储不可用，项目排序仅在当前窗口生效。</small>}
      {!rows.size && <p>没有匹配的项目</p>}
      {group('置顶项目', order.pins, true)}
      {group('当前项目', [current])}
      {group('最近访问', order.visits.filter((id) => id !== current).slice(0, 6))}
      {group('其他项目', [...rows.keys()])}
    </>
  )
}
