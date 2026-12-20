import { parseBuild } from '../packages/contracts/acceptance-record.ts'
import type { Build } from '../packages/contracts/handover.ts'

const marker = '<meta name="vibeone-release" content="'
function releaseTag(manifest: Build) {
  return marker + encodeURIComponent(JSON.stringify(parseBuild(manifest))) + '">'
}

export function assertBinding(html: string, manifest: Build) {
  const head = html.indexOf('</head>')
  const index = html.indexOf(marker)
  if (
    index < 0 ||
    index !== html.lastIndexOf(marker) ||
    head <= index ||
    html.slice(index, head) !== releaseTag(manifest)
  )
    throw Error('Installer identity missing or mismatched')
}

export function bindInstaller(html: string, manifest: Build) {
  const result = html.replace('</head>', () => releaseTag(manifest) + '</head>')
  assertBinding(result, manifest)
  return result
}
