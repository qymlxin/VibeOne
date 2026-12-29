import { X } from 'lucide-react'
import './ticket-origin.css'

export function BatchFilter({ id, clear }: { id: string; clear: () => void }) {
  return (
    <div className="ti-batch">
      <span>
        导入批次 <code>{id}</code>
      </span>
      <button type="button" className="link" onClick={clear}>
        <X size={14} aria-hidden />
        移除批次筛选
      </button>
    </div>
  )
}
export function Provenance({ data }: { data: { batch: string; line: number; opened?: string } }) {
  return (
    <small className="ti-provenance">
      {data.opened && <>原创建时间 {data.opened} · </>}CSV 第 {data.line} 行 · 批次{' '}
      <code>{data.batch}</code>
    </small>
  )
}
