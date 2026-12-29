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

export function shouldPackage({ event, ref, current, before, baseline, retry }) {
  const mainPush = event === 'push' && ref === 'refs/heads/main'
  if (!mainPush && event !== 'pull_request') return false
  if (!/^[0-9a-f]{40}$/.test(before) || /^0+$/.test(before))
    throw Error('Missing baseline commit for desktop version check')
  const previous = baseline(before).split('.').map(BigInt)
  const next = current.split('.').map(BigInt)
  const index = next.findIndex((part, i) => part !== previous[i])
  if (index < 0) return mainPush && Boolean(retry?.(before, current))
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

// A corrected build script needs a new commit. Keep the original milestone version
// and all verification jobs. Read the marker only from the main push's tip.
function retryMilestone(before, current) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
  const commit = git('log', '-1', '--format=%(trailers:key=Release-Retry,valueonly)').trim()
  if (!commit) return false
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('Retry requires one full milestone commit')
  if (git('tag', '--list', 'v' + current)) throw Error('This release is already tagged')
  if (
    git('rev-parse', 'HEAD^1').trim() !== before ||
    !git('rev-list', '--first-parent', before, '^' + commit + '^1')
      .split('\n')
      .includes(commit)
  )
    throw Error('Retry requires a milestone in the main first-parent history')

  const parent = git('rev-parse', commit + '^1').trim()
  if (
    versionAt(commit) !== current ||
    !shouldPackage({
      event: 'push',
      ref: 'refs/heads/main',
      current,
      before: parent,
      baseline: versionAt,
    })
  )
    throw Error('Retry requires the original desktop version increase')

  const packaging =
    /^(?:clients\/desktop\/distribution\/[\w-]+\.mjs|scripts\/(?:desktop-version|chat-archive|chat-package|verify-chat-package|release-assets|release-files)\.mjs|\.github\/workflows\/chat\.yml)$/
  const supporting =
    /^(?:docs\/.*\.md|delivery\/docs\/(?:guides|design\/delivery)\/claim-recovery(?:\.zh-CN)?\.md|MEMORY(?:\.zh-CN)?\.md|(?:clients\/desktop\/test|scripts)\/[\w-]+\.test\.mjs)$/
  const changed = (...options) =>
    git('diff', '--no-renames', '--name-only', '-z', ...options, commit, 'HEAD', '--')
      .split('\0')
      .filter(Boolean)
  const paths = changed()
  // The optional kit ships this recovery command. Its repair and regression
  // must both modify existing files. No other delivery code is eligible.
  const recovery = ['delivery/scripts/claim-storage.ts', 'delivery/tests/claim-storage.test.ts']
  const modified = new Set(changed('--diff-filter=M'))
  const repaired = recovery.every((path) => modified.has(path))
  if (
    !paths.some((path) => packaging.test(path)) ||
    paths.some(
      (path) =>
        !packaging.test(path) && !supporting.test(path) && !(repaired && recovery.includes(path)),
    )
  )
    throw Error('Retry requires a packaging fix without product changes')
  console.log('Retrying unpublished desktop milestone', commit)
  return true
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const current = versionAt()
  const packageBuild = shouldPackage({
    event: process.env.GITHUB_EVENT_NAME,
    ref: process.env.GITHUB_REF,
    current,
    before: process.env.VIBEONE_BEFORE,
    baseline: versionAt,
    retry: retryMilestone,
  })
  console.log('Desktop ' + current + (packageBuild ? ' · package after checks' : ' · checks only'))
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      'package=' + packageBuild + '\nversion=' + current + '\n',
    )
}
