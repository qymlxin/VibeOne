// Ported from the desktop SessionAvatar at 2820a8a.
import { Crown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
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
  const seed = agent.fixed ? 0 : tint(agent.id)
  color ??= AVATAR_COLORS[seed % AVATAR_COLORS.length]
  const normalizedShape = shape ?? AVATAR_SHAPES[seed % AVATAR_SHAPES.length]?.id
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
