import { lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, sep } from 'node:path'

const within = (base, dir) => dir === base || dir.startsWith(base + sep)

function directoryId(path) {
  const stat = lstatSync(path, { bigint: true })
  if (!stat.isDirectory() || realpathSync(path) !== path) throw Error('workspace')
  return String(stat.dev) + ':' + String(stat.ino)
}

// The picker can still select a non-Git directory for read-only Claude.
// Only a real, external checkout can be offered for native write approval.
export function checkoutScope(workspace, data) {
  try {
    if (
      !isAbsolute(workspace) ||
      workspace === '/' ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(workspace) ||
      within(workspace, data) ||
      within(data, workspace) ||
      within(join(dirname(data), 'VibeOne-local-v1'), workspace)
    )
      return null
    return Object.freeze({
      root: directoryId(workspace),
      git: directoryId(join(workspace, '.git')),
    })
  } catch {
    return null
  }
}

export function verifyScope(scope, workspace, data) {
  const now = checkoutScope(workspace, data)
  if (
    !scope ||
    !now ||
    Object.keys(scope).length !== 2 ||
    !Object.hasOwn(scope, 'root') ||
    !Object.hasOwn(scope, 'git') ||
    scope.root !== now.root ||
    scope.git !== now.git
  )
    throw Error('workspace')
  return now
}
