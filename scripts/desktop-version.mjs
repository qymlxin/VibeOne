// The desktop manifest is the only distribution version. This check never writes a version.
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const name = '@vibeone/chat-desktop'
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function desktopVersion(manifest, lock) {
  const root = lock.packages?.['']
  const { version } = manifest
  if (
    manifest.name !== name ||
    typeof version !== 'string' ||
    version.length > 32 ||
    !stable.test(version) ||
    lock.name !== name ||
    root?.name !== name ||
    lock.version !== version ||
    root.version !== version
  )
    throw Error('Use matching stable desktop versions in both the manifest and lockfile')
  return version
}

export function shouldPackage({ event, ref, current, before, baseline }) {
  const mainPush = event === 'push' && ref === 'refs/heads/main'
  if (!mainPush && event !== 'pull_request') return false
  if (!/^[0-9a-f]{40}$/.test(before) || /^0+$/.test(before))
    throw Error('Missing baseline commit for desktop version check')
  const previous = baseline(before).split('.').map(BigInt)
  const next = current.split('.').map(BigInt)
  const index = next.findIndex((part, i) => part !== previous[i])
  if (index < 0) return false
  if (next[index] < previous[index]) throw Error('Refusing a desktop version downgrade')
  return mainPush
}

function versionAt(commit) {
  function read(filename) {
    const path = 'clients/desktop/' + filename
    const data = commit
      ? execFileSync('git', ['show', commit + ':' + path], { encoding: 'utf8' })
      : readFileSync(path, 'utf8')
    return JSON.parse(data)
  }
  return desktopVersion(read('package.json'), read('package-lock.json'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const current = versionAt()
  const packageBuild = shouldPackage({
    event: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    current,
    before: process.env.VIBEONE_BEFORE,
    baseline: versionAt,
  })
  console.log('Desktop ' + current + (packageBuild ? ' · package after checks' : ' · checks only'))
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      'package=' + packageBuild + '\nversion=' + current + '\n',
    )
}
