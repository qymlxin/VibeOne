import { downloadJson } from '../../apps/web/src/download.ts'
import { bookLimit } from '../../packages/contracts/handover.ts'
import {
  decodeRecord,
  openItems,
  parseBuild,
  recordText,
} from '../../packages/contracts/acceptance-record.ts'
import { Handover } from './handover-view.tsx'

function boundRelease() {
  const tags = document.head.querySelectorAll<HTMLMetaElement>('meta[name="vibeone-release"]')
  if (tags.length !== 1 || tags[0]!.content.length > 8192) return undefined
  try {
    return parseBuild(JSON.parse(decodeURIComponent(tags[0]!.content)))
  } catch {
    return undefined
  }
}

export function AcceptanceInstall() {
  return (
    <Handover
      release={boundRelease()}
      read={async (file, scope) => {
        if (!file.size || file.size > bookLimit) throw Error()
        const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
          await file.arrayBuffer(),
        )
        return decodeRecord(text, scope)
      }}
      download={(data, mode) => {
        const book = decodeRecord(recordText(data), data)
        const title =
          'vibeone-' + book.environment + '-' + book.release.revision.slice(0, 12) + '.acceptance'
        const open = mode === 'open'
        const text = open ? JSON.stringify(openItems(book), null, 2) + '\n' : recordText(book)
        downloadJson(new TextEncoder().encode(text), title + (open ? '.open.json' : '.json'))
      }}
    />
  )
}
