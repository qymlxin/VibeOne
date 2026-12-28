import React, { useState, useEffect } from 'react'
import { ZoomIn, ZoomOut, Maximize } from 'lucide-react'

function Preview({ sessionId, request, fileTarget, onTitle }) {
  const [path, type] = useState(fileTarget?.path ?? '')
  const [image, show] = useState()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [zoom, scale] = useState()
  async function load(relative) {
    if (busy || !relative) return
    wait(true)
    fail('')
    show(undefined)
    scale(undefined)
    try {
      const data = await request(
        '/sessions/' + sessionId + '/image?path=' + encodeURIComponent(relative),
      )
      show(data)
      onTitle?.(data.path.split('/').at(-1))
    } catch (e) {
      fail(e.message.replace(/^.*Error: /, ''))
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    if (fileTarget?.path) void load(fileTarget.path)
  }, [fileTarget])
  return (
    <section className="raster-preview" aria-label="图片预览">
      <form
        className="path-line"
        onSubmit={(e) => {
          e.preventDefault()
          void load(path)
        }}
      >
        <input
          value={path}
          aria-label="图片文件路径"
          placeholder="图片相对路径"
          disabled={busy}
          maxLength={1024}
          onChange={(e) => type(e.target.value)}
        />
        <button disabled={busy || !path}>{image?.path === path ? '重新加载' : '查看图片'}</button>
      </form>
      {busy && <p role="status">正在生成本机预览…</p>}
      {error && <p role="alert">{error}</p>}
      {image ? (
        <>
          <div className="path-line">
            <button
              disabled={zoom === 25}
              aria-label="缩小预览"
              onClick={() => scale((zoom ?? 100) - 25)}
            >
              <ZoomOut />
            </button>
            <button title="设为预览原始尺寸" onClick={() => scale(100)}>
              {zoom ? zoom + '%' : '适应'}
            </button>
            <button
              disabled={zoom === 400}
              aria-label="放大预览"
              onClick={() => scale((zoom ?? 100) + 25)}
            >
              <ZoomIn />
            </button>
            <button aria-label="适应窗口" onClick={() => scale(undefined)}>
              <Maximize />
              适应窗口
            </button>
          </div>
          <div className="raster-canvas" tabIndex={0}>
            <img
              alt={image.path}
              draggable={false}
              src={'data:image/png;base64,' + image.png}
              className={!zoom ? 'fit' : undefined}
              style={zoom ? { width: Math.round((image.previewWidth * zoom) / 100) } : undefined}
              onError={() => fail('预览失败，请重试。')}
            />
          </div>
          <small>
            {image.path} · {image.width} × {image.height} · {image.size.toLocaleString()} B
          </small>
          <small>
            静态预览 · {image.previewWidth} × {image.previewHeight} · 仅在本机生成
          </small>
        </>
      ) : (
        !busy && (
          <p>
            支持 PNG、JPEG、GIF、WebP。最多 2 MiB、419 万像素，单边不超过 4096。仅显示静态预览。
          </p>
        )
      )}
    </section>
  )
}

export default {
  apiVersion: '0.1',
  activate({ panels, services }) {
    panels.register('image', (props) => <Preview {...props} request={services.workbench.request} />)
  },
}
