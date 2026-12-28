import { bytes } from './host.ts'
const max = 512 * 1024
const invalid = '请选择不超过 12 MiB 的 PNG、JPEG、WebP 或 GIF 图片，原图不超过 2400 万像素。'
export function source(data: string) {
  return 'data:image/jpeg;base64,' + data
}

// Reject huge sources before asking the browser to allocate a bitmap. ICC,
// EXIF and filenames never travel with the normalized image.
function dimensions(v: DataView): [number, number] {
  if (v.byteLength < 26) throw Error(invalid)
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452)
    return [v.getUint32(16), v.getUint32(20)]
  if (v.getUint32(0) === 0x47494638) return [v.getUint16(6, true), v.getUint16(8, true)]
  if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250 && v.byteLength >= 30) {
    const flag = v.getUint32(12)
    if (flag === 0x56503858)
      return [(v.getUint32(24, true) & 0xffffff) + 1, (v.getUint32(26, true) >>> 8) + 1]
    if (flag === 0x5650384c) {
      const bits = v.getUint32(21, true)
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]
    }
    if (flag === 0x56503820) return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff]
  }
  if (v.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 <= v.byteLength;) {
      if (v.getUint8(i) !== 255) break
      const marker = v.getUint8(i + 1)
      if (marker === 255) {
        i++
        continue
      }
      const length = v.getUint16(i + 2)
      if (length < 2 || marker === 0xda) break
      if (marker >= 0xc0 && marker <= 0xc2) return [v.getUint16(i + 7), v.getUint16(i + 5)]
      i += 2 + length
    }
  }
  throw Error(invalid)
}

// Canvas often adds an ICC profile. Retain the tables, baseline frame,
// scan and entropy bytes only, regardless of source or browser.
function strip(url: string): string {
  if (!url.startsWith(source(''))) throw Error(invalid)
  const data = atob(url.slice(source('').length))
  let clean = data.slice(0, 2),
    baseline = false
  for (let i = 2; i + 4 <= data.length && data.charCodeAt(i) === 255;) {
    const marker = data.charCodeAt(i + 1)
    if (marker === 0xda && baseline) return btoa(clean + data.slice(i))
    const end = i + 2 + data.charCodeAt(i + 2) * 256 + data.charCodeAt(i + 3)
    if (end < i + 4 || end > data.length) break
    if (marker === 0xc0) baseline = true
    if (marker !== 0xfe && (marker < 0xe0 || marker > 0xef)) clean += data.slice(i, end)
    i = end
  }
  throw Error('当前浏览器无法导出基线 JPEG。')
}

async function normalize(file: File) {
  if (file.size > 12 * 1024 * 1024) throw Error(invalid)
  const [w, h] = dimensions(new DataView(await file.slice(0, 1024 * 1024).arrayBuffer()))
  if (!w || !h || w * h > 24_000_000 || Math.max(w, h) > 12000) throw Error(invalid)
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error(invalid)
  })
  const canvas = document.createElement('canvas')
  try {
    if (bitmap.width * bitmap.height !== w * h) throw Error(invalid)
    for (const [edge, quality] of [
      [1600, 0.88],
      [1600, 0.74],
      [1280, 0.7],
      [960, 0.65],
      [800, 0.55],
    ] as const) {
      const factor = Math.min(1, edge / Math.max(w, h))
      canvas.width = Math.max(1, Math.round(factor * bitmap.width))
      canvas.height = Math.max(1, Math.round(factor * bitmap.height))
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw Error(invalid)
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const url = canvas.toDataURL('image/jpeg', quality)
      if (url.length > 700 * 1024) continue
      const raw = strip(url)
      if (atob(raw).length <= max) return raw
    }
    throw Error('图片超过 512 KiB，请裁剪后再试。')
  } finally {
    bitmap.close()
    canvas.width = 0
    canvas.height = 0
  }
}

export async function prepare(files: File[], remaining: number) {
  const images: string[] = [],
    chunks: string[] = []
  if (files.length > 5) throw Error('每次最多选择五个文件。')
  for (const f of files) {
    if (f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(f.name)) {
      if (images.length >= remaining) throw Error('每条消息最多添加两张图片。')
      images.push(await normalize(f))
    } else {
      const error = Error('请使用 UTF-8 文本文件，含正文合计不超过 32,000 字节。')
      if (f.size > 32000 || bytes(f.name) > 512 || /[\0\r\n]/.test(f.name)) throw error
      const text = await f
        .arrayBuffer()
        .then((b) => new TextDecoder('utf-8', { fatal: true }).decode(b))
        .catch(() => {
          throw error
        })
      if (!text.trim() || text.includes('\0')) throw error
      chunks.push('附件「' + f.name + '」\n' + text + '\n')
    }
  }
  return { images, chunk: chunks.join('\n') }
}
