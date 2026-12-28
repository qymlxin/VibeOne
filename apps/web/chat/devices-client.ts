import { useEffect, useState } from 'react'
import { HostError, type Project, type Session, type Turn } from './host.ts'

type Lifetime = { now: number; expiresAt: number }
export type Challenge = Lifetime & { id: string; code: string }
export type Pairing = Lifetime & { token: string; verification: string }
export type Device = {
  id: string
  name: string
  state: 'pending' | 'issued' | 'active'
  expiresAt: number
}
export type Listing = { now: number; devices: Device[] }
type Progress = Pick<
  Session,
  'id' | 'title' | 'updatedAt' | 'turnCount' | 'paused' | 'active' | 'queued'
>
type Message = Pick<Turn, 'seq' | 'text' | 'status' | 'answer' | 'updatedAt'>
type View = Lifetime &
  ({ state: 'pending' } | { state: 'active'; project: Pick<Project, 'name' | 'id'> })
export type Screen = {
  view: View
  sessions?: Progress[]
  detail?: { title: string; turns: Message[] }
}

export const ungroup = (value: string) => value.replace(/[\s-]/g, '').toLowerCase()
export const grouped = (value: string) =>
  value
    .toUpperCase()
    .match(/.{1,4}/g)
    ?.join(' ')

// This client has no general-purpose URL input or access to a primary Host.
async function deviceRequest<T>(path: string, token?: string, signal?: AbortSignal, data?: object) {
  const deadline = AbortSignal.timeout(10000)
  const response = await fetch('/v1/devices/' + path, {
    credentials: 'omit',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    method: data ? 'POST' : 'GET',
    body: data ? JSON.stringify(data) : undefined,
    headers: {
      ...(token ? { Authorization: 'Device ' + token } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    keepalive: path === 'leave',
  })
  if (!response.ok) throw new HostError(response.status)
  return (await response.json()) as T
}

export function claim(name: string, code: string) {
  return deviceRequest<Pairing>('claim', undefined, undefined, { name, code })
}
export function leave(token: string) {
  // A browser may already be offline. Expiry and primary revocation still apply.
  void deviceRequest('leave', token, undefined, {}).catch(() => {})
}
export async function readScreen(token: string, id: string, signal: AbortSignal): Promise<Screen> {
  const view = await deviceRequest<View>('state', token, signal)
  if (view.state === 'pending') return { view }
  if (id) {
    const detail = await deviceRequest<Screen['detail']>(
      'sessions/' + encodeURIComponent(id),
      token,
      signal,
    )
    return { view, detail }
  }
  const { sessions } = await deviceRequest<Pick<Screen, 'sessions'>>('space', token, signal)
  return { view, sessions }
}

type Loader<T> = (signal: AbortSignal) => Promise<T>
type Snapshot<T> = { source: Loader<T>; value?: T; received: number; error?: number }

// Run only one request chain at a time. Hide the second screen immediately
// when backgrounded or offline, and always revalidate before redisplay.
export function useDevicePoll<T>(load: Loader<T>, enabled: boolean, privateView = false) {
  const [snapshot, set] = useState<Snapshot<T>>()
  const [revision, bump] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let timer: number
    let request: AbortController | undefined
    function stop() {
      clearTimeout(timer)
      request?.abort()
    }
    async function refresh() {
      stop()
      if (document.hidden || !navigator.onLine) {
        if (!navigator.onLine) set({ source: load, received: Date.now(), error: 0 })
        else if (privateView) set(undefined)
        return
      }
      const current = new AbortController()
      request = current
      const received = Date.now()
      try {
        const value = await load(current.signal)
        if (!current.signal.aborted) set({ source: load, value, received })
      } catch (e) {
        if (!current.signal.aborted)
          set({ source: load, received, error: e instanceof HostError ? e.status : 0 })
      }
      if (!current.signal.aborted) timer = window.setTimeout(refresh, 3000)
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    return () => {
      stop()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
    }
  }, [load, revision, enabled, privateView])
  const current = snapshot?.source === load ? snapshot : undefined
  return { ...current, refresh: () => bump((x) => x + 1) }
}
