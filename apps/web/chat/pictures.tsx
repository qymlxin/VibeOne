import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Images, X } from 'lucide-react'
import type { Host } from './host.ts'
import { Sheet } from './ui.tsx'
import { source } from './images.ts'
import './pictures.css'

function Preview({
  images,
  initial,
  close,
}: {
  images: string[]
  initial: number
  close: () => void
}) {
  const [index, set] = useState(initial)
  const data = images[index]
  if (!data) return null
  return (
    <Sheet title={'图片预览 · ' + (index + 1) + ' / ' + images.length} close={close}>
      <img className="vo-picture" alt={'附件 ' + (index + 1)} src={source(data)} />
      <div className="row between">
        <button disabled={!index} onClick={() => set(index - 1)}>
          上一张
        </button>
        <small>JPEG · {Math.ceil(atob(data).length / 1024)} KiB</small>
        <button disabled={index + 1 >= images.length} onClick={() => set(index + 1)}>
          下一张
        </button>
      </div>
    </Sheet>
  )
}

export function ImageDraft({
  images,
  busy,
  remove,
}: {
  images: string[]
  busy: boolean
  remove: (i: number) => void
}) {
  const [index, open] = useState<number>()
  return (
    <div className="vo-pictures">
      <div className="row wrap">
        {images.map((data, i) => (
          <div key={i}>
            <button
              type="button"
              className="vo-thumb"
              aria-label={'预览图片 ' + (i + 1)}
              onClick={() => open(i)}
            >
              <img src={source(data)} alt="" />
            </button>
            <button
              className="icon"
              type="button"
              disabled={busy}
              aria-label={'移除图片 ' + (i + 1)}
              onClick={() => remove(i)}
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
      <small>仅发送预览帧 · 项目成员可查看</small>
      {index !== undefined && (
        <Preview images={images} initial={index} close={() => open(undefined)} />
      )}
    </div>
  )
}

export function ImageHistory({
  host,
  pid,
  id,
  count,
}: {
  host: Host
  pid: string
  id: string
  count: number
}) {
  const [open, set] = useState(false)
  const items = useQuery({
    queryKey: ['images', pid, id],
    queryFn: ({ signal }) => host.resource<{ images: string[] }>(pid, 'images', id, signal),
    enabled: open,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  return (
    <>
      <button className="chip" onClick={() => set(true)}>
        <Images />
        查看图片 · {count}
      </button>
      {open &&
        (!items.data ? (
          <Sheet title="查看图片" close={() => set(false)}>
            {items.isError ? (
              <div role="alert">
                图片加载失败。<button onClick={() => void items.refetch()}>重试</button>
              </div>
            ) : (
              <p role="status">正在加载图片…</p>
            )}
          </Sheet>
        ) : (
          <Preview images={items.data.images} initial={0} close={() => set(false)} />
        ))}
    </>
  )
}
