// Build all platform icons from the same approved, versioned SVG.
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const svg = readFileSync(new URL('../../assets/brand/vibeone-app-icon.svg', import.meta.url))
const dist = fileURLToPath(new URL('dist/', import.meta.url))
mkdirSync(dist, { recursive: true })
const png = (width) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render().asPng()
writeFileSync(join(dist, 'vibeone.png'), png(512))
if (process.platform === 'darwin') {
  const chunk = (type, body) => {
    const header = Buffer.alloc(8)
    header.write(type)
    header.writeUInt32BE(8 + body.length, 4)
    return Buffer.concat([header, body])
  }
  const images = ['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10'].map((type, i) =>
    chunk(type, png(16 << i)),
  )
  writeFileSync(join(dist, 'vibeone.icns'), chunk('icns', Buffer.concat(images)))
}
if (process.platform === 'win32') {
  const graphic = png(256)
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  header.writeUInt16LE(1, 10)
  header.writeUInt16LE(32, 12)
  header.writeUInt32LE(graphic.length, 14)
  header.writeUInt32LE(header.length, 18)
  writeFileSync(join(dist, 'vibeone.ico'), Buffer.concat([header, graphic]))
}
