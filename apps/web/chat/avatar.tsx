// Ported from the desktop SessionAvatar at 2820a8a.
import { Crown, RotateCcw } from 'lucide-react'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { AVATAR_COLORS, AVATAR_SHAPES } from './appearance.ts'
import type { Agent } from './host.ts'
import './avatar.css'

export function initials(name: string) {
  return (
    name.match(/[A-Z]/g)?.slice(0, 2).join('') || Array.from(name).slice(0, 2).join('')
  ).toUpperCase()
}
export function tint(id: string) {
  return Array.from(id).reduce((n, c) => (31 * n + c.charCodeAt(0)) >>> 0, 0)
}
type Look = { color: string; shape: string }
type Settings = { choices: Map<string, Look>; temporary: boolean }
const Avatars = createContext<(Settings & { change(id: string, look?: Look): void }) | null>(null)

function original(agent: Agent): Look {
  const seed = agent.fixed ? 0 : tint(agent.id)
  return {
    color: AVATAR_COLORS[seed % AVATAR_COLORS.length]!,
    shape: AVATAR_SHAPES[seed % AVATAR_SHAPES.length]!.id,
  }
}

function read(scope: string): Settings {
  const choices = new Map<string, Look>()
  try {
    const raw = localStorage.getItem(scope)
    if (raw) {
      const data: unknown = JSON.parse(raw)
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const [id, look] of Object.entries(data)) {
          if (
            AVATAR_COLORS.includes(look?.color) &&
            AVATAR_SHAPES.some((s) => s.id === look.shape)
          ) {
            choices.set(id, { color: look.color, shape: look.shape })
          }
        }
      }
    }
    return { choices, temporary: false }
  } catch (error) {
    // Invalid JSON can be replaced on the next edit. Restricted storage stays in memory.
    return { choices, temporary: !(error instanceof SyntaxError) }
  }
}

export function AvatarProject({
  userId,
  projectId,
  children,
}: {
  userId: string
  projectId: string
  children: ReactNode
}) {
  const scope = 'vo:avatar:1:' + JSON.stringify([userId, projectId])
  return (
    <AvatarScope key={scope} scope={scope}>
      {children}
    </AvatarScope>
  )
}

function AvatarScope({ scope, children }: { scope: string; children: ReactNode }) {
  const [settings, set] = useState(() => read(scope))
  useEffect(() => {
    if (settings.temporary) return
    function sync(event: StorageEvent) {
      if (event.key === scope || event.key === null) set(read(scope))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [scope, settings.temporary])

  const value = useMemo(
    () => ({
      ...settings,
      change(id: string, look?: Look) {
        const choices = new Map(settings.choices)
        if (look) choices.set(id, look)
        else choices.delete(id)
        try {
          if (choices.size) localStorage.setItem(scope, JSON.stringify(Object.fromEntries(choices)))
          else localStorage.removeItem(scope)
          set({ choices, temporary: false })
        } catch {
          set({ choices, temporary: true })
        }
      },
    }),
    [settings, scope],
  )
  return <Avatars.Provider value={value}>{children}</Avatars.Provider>
}

export function Avatar({
  agent,
  animated = false,
  color,
  shape,
}: {
  agent: Agent
  animated?: boolean
  color?: string
  shape?: string
}) {
  const look = useContext(Avatars)?.choices.get(agent.id) ?? original(agent)
  color ??= look.color
  const normalizedShape = shape ?? look.shape
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    if (!animated || typeof IntersectionObserver === 'undefined') {
      return
    }
    const el = svgRef.current
    if (!el) return
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [animated])

  return (
    <span className="agent-avatar-root" aria-hidden="true">
      <svg
        ref={svgRef}
        viewBox="0 0 40 40"
        className={animated && visible ? 'agent-avatar-animated' : ''}
      >
        <g className="agent-avatar-body" fill={color || '#3564f5'}>
          {normalizedShape === 'square' ? (
            <rect x="3" y="3" width="34" height="34" rx="11" />
          ) : normalizedShape === 'diamond' ? (
            <rect x="6" y="6" width="28" height="28" rx="8" transform="rotate(45 20 20)" />
          ) : normalizedShape === 'hexagon' ? (
            <path d="M17 2Q20 0 23 2L35 9Q38 11 38 14V26Q38 29 35 31L23 38Q20 40 17 38L5 31Q2 29 2 26V14Q2 11 5 9Z" />
          ) : normalizedShape === 'capsule' ? (
            <rect x="1" y="7" width="38" height="26" rx="13" />
          ) : normalizedShape === 'triangle' ? (
            <path d="M15 5Q20 -2 25 5L38 29Q42 37 33 37H7Q-2 37 2 29Z" />
          ) : (
            <circle cx="20" cy="20" r="18" />
          )}
        </g>
        <g className="agent-avatar-eyes" fill="#ffffff">
          <rect x="13" y="14" width="4" height="11" rx="2" />
          <rect x="23" y="14" width="4" height="11" rx="2" />
        </g>
      </svg>
      {agent.fixed && <Crown size={11} />}{' '}
    </span>
  )
}

const colorNames = ['钴蓝', '松绿', '紫罗兰', '橙色', '珊瑚红', '湖蓝', '琥珀黄', '玫红']
const modes = { color: '颜色', shape: '形状' } as const
const palette = {
  color: AVATAR_COLORS.map((id, index) => ({ id, label: colorNames[index] ?? id })),
  shape: AVATAR_SHAPES,
}

export function AppearanceEditor({ agents }: { agents?: readonly Agent[] }) {
  const settings = useContext(Avatars)
  const group = useId()
  const [selected, select] = useState('')
  const [mode, show] = useState<keyof Look>('color')
  const agent = agents?.find((a) => a.id === selected) ?? agents?.[0]
  if (!agent || !settings) {
    return <small role="status">{agents ? '暂无可设置头像的成员' : '正在加载成员…'}</small>
  }
  const saved = settings.choices.get(agent.id)
  const fallback = original(agent)
  const look = saved ?? fallback

  return (
    <section className="avatar-editor" aria-label="成员头像">
      <div className="row between">
        <h3>成员头像</h3>
        <div className="avatar-modes" role="radiogroup" aria-label="编辑头像属性">
          {(['color', 'shape'] as const).map((key) => (
            <label key={key}>
              <input
                type="radio"
                name={group + 'mode'}
                checked={mode === key}
                onChange={() => show(key)}
              />
              <span>{modes[key]}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="avatar-options">
        <Avatar agent={agent} animated />
        <select
          aria-label="选择头像成员"
          value={agent.id}
          title={agent.name}
          onChange={(e) => select(e.target.value)}
        >
          {agents?.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="avatar-reset"
          aria-label="重置当前成员头像"
          aria-disabled={!saved}
          onClick={() => saved && settings.change(agent.id)}
        >
          <RotateCcw size={14} /> 重置
        </button>
        <div
          className={'avatar-palette avatar-' + mode}
          role="radiogroup"
          aria-label={'头像' + modes[mode]}
        >
          {palette[mode].map(({ id, label }) => (
            <label key={id} title={label}>
              <input
                type="radio"
                name={group + 'pick'}
                aria-label={label}
                checked={look[mode] === id}
                onChange={() => {
                  const next = { ...look, [mode]: id }
                  settings.change(
                    agent.id,
                    next.color === fallback.color && next.shape === fallback.shape
                      ? undefined
                      : next,
                  )
                }}
              />
              <span>
                {mode === 'color' ? (
                  <i style={{ backgroundColor: id }} />
                ) : (
                  <Avatar agent={{ ...agent, fixed: false }} color={look.color} shape={id} />
                )}
              </span>
            </label>
          ))}
        </div>
      </div>
      <small role="status">
        {settings.temporary
          ? '浏览器限制了存储，离开当前项目后修改将丢失。'
          : '仅保存在此浏览器，不影响其他成员。'}
      </small>
    </section>
  )
}
