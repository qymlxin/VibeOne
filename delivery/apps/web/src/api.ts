import type { Draft } from '../../../packages/contracts/connections.ts'
import { createContext, useContext, useEffect, useState } from 'react'
import { QueryClient, useQuery } from '@tanstack/react-query'
import type {
  Session,
  Workspace,
  Page,
  QueueMap,
  QueueName,
} from '../../../packages/contracts/views.ts'
import type { Applied, Command } from '../../../packages/contracts/commands.ts'
import type { Source } from '../../../packages/contracts/model.ts'
import type { Tab, View, route } from './labels.ts'

export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 4_000 } },
})
export async function request<T>(
  url: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  key?: string,
): Promise<T> {
  const headers: Record<string, string> = { 'X-VibeOne': 'web' }
  const revision = client.getQueryData<Session>(['session'])?.sessionRevision
  if (revision) headers['X-VibeOne-Session'] = revision
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (key) headers['Idempotency-Key'] = key
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
  })
  if (!res.ok) {
    if (res.status === 401 && (url !== '/api/session' || method === 'DELETE'))
      void client.invalidateQueries({ queryKey: ['session'] })
    const info = await res.json().catch(() => null)
    throw new Error(info?.message || '服务暂时不可用，请稍后重试')
  }
  return res.json() as Promise<T>
}
export function failure(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : '连接失败，请检查网络后重试'
}
interface State {
  connectionDrafts: Map<string, Draft[]>
  ws: Workspace
  workspaceStale: boolean
  sessionRevision?: string
  url: string
  demo: boolean
  current: ReturnType<typeof route>
  go: (view: View, id?: string, tab?: Tab, task?: string) => void
  menu: () => void
  notify: (message: string) => void
  refresh: () => Promise<void>
  apply: (c: Command, key?: string) => Promise<Applied>
}
export const AppContext = createContext<State | null>(null)
export function useApp() {
  const state = useContext(AppContext)
  if (!state) throw Error('Missing project context')
  return state
}
export function useEndpoint<T>(path: string, interval?: number) {
  const { url, sessionRevision } = useApp()
  return useQuery({
    queryKey: ['data', url, sessionRevision, path],
    queryFn: () => request<T>(url + path),
    enabled: !!path,
    refetchInterval: interval,
  })
}
export function usePage<K extends QueueName>(
  kind: K,
  scope = 'all',
  search = '',
  {
    resource,
    source,
    conversation,
    batch,
  }: { resource?: string; source?: Source | ''; conversation?: string; batch?: string } = {},
) {
  const [from, setFrom] = useState({ query: '', offset: 0 })
  const [q, set] = useState(search)
  useEffect(() => {
    const timer = setTimeout(() => set(search.trim()), 140)
    return () => clearTimeout(timer)
  }, [search])
  const params = new URLSearchParams({ kind, scope, q, limit: '40' })
  if (resource) params.set('resource', resource)
  if (source) params.set('source', source)
  if (conversation) params.set('conversation', conversation)
  if (batch) params.set('batch', batch)
  const query = params.toString()
  const offset = from.query === query ? from.offset : 0
  const result = useEndpoint<Page<QueueMap[K]>>('/queue?' + query + '&offset=' + offset)
  function jump(offset: number) {
    setFrom({ query, offset })
  }
  useEffect(() => {
    if (offset && result.data && !result.data.items.length) setFrom({ query, offset: 0 })
  }, [result.data, offset, query])
  return { ...result, jump, settled: q === search.trim() && !result.isFetching && !result.error }
}
