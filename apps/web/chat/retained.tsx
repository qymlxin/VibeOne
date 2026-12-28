import { useEffect, useRef, useState } from 'react'
import type { Extensions } from './extensions.ts'

type Retained = Awaited<ReturnType<Extensions['retained']>>
export function RetainedData({
  id,
  name,
  host,
  reset,
  busy,
}: {
  id: string
  name: string
  host: Extensions
  reset: () => void
  busy: boolean
}) {
  const [view, set] = useState<Retained>()
  const [error, warn] = useState('')
  const [loading, wait] = useState(true)
  const [cleared, clear] = useState(false)
  const back = useRef<HTMLButtonElement>(null)
  async function inspect(revision?: string) {
    wait(true)
    warn('')
    try {
      set(await host.retained(id, revision))
      clear(!!revision)
    } catch (e) {
      set(undefined)
      warn(e instanceof Error ? e.message : '无法检查本地数据，请重试。')
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void inspect()
  }, [host, id])
  useEffect(() => {
    if (!loading) back.current?.focus()
  }, [loading])
  return (
    <div className="app-info">
      {loading ? (
        <small role="status">正在检查本机数据…</small>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : view?.revision ? (
        <>
          <strong>清除{name}的本地数据？</strong>
          <p>
            当前账号在本项目中约 {Math.ceil(view.bytes / 1024)} KiB
            的记录将从此浏览器永久移除，无法撤销。
          </p>
        </>
      ) : (
        <p role="status">{cleared ? '已清除本地记录。' : '当前项目尚无本地记录。'}</p>
      )}
      <div className="actions">
        <button ref={back} disabled={busy || loading} onClick={reset}>
          返回
        </button>
        {error && (
          <button disabled={busy || loading} onClick={() => void inspect()}>
            重新核对
          </button>
        )}
        {view?.revision && (
          <button
            disabled={busy || loading}
            className="danger"
            onClick={() => void inspect(view.revision!)}
          >
            确认清除
          </button>
        )}
      </div>
    </div>
  )
}
