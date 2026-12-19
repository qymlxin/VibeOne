import { createHash } from 'node:crypto'
import { mkdir, realpath, writeFile, rm } from 'node:fs/promises'
import { dirname, join, resolve, basename } from 'node:path'
import { prepare, verifiedPatch, isInside } from './workspace.ts'

export interface ExportOptions {
  project: string
  repo: string
  root: string
  requirement: string
  base: string
  tree: string
  to: string
}
async function resolvedTarget(dir: string): Promise<string> {
  try {
    return await realpath(dir)
  } catch (error) {
    const parent = dirname(dir)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dir === parent) throw error
    return join(await resolvedTarget(parent), basename(dir))
  }
}
export async function exportReview(options: ExportOptions) {
  const { repo, root, requirement, project, base, tree, to } = options
  if (
    !repo ||
    !root ||
    !to ||
    !/^[A-Z][A-Z0-9]{1,11}$/.test(project) ||
    !requirement.startsWith(project + '-') ||
    ![base, tree].every((id) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id))
  )
    throw Error('Invalid review options')
  const checkout = await prepare(repo, root, requirement, true)
  const target = await resolvedTarget(resolve(to))
  if (isInside(await realpath(root), target) || isInside(await realpath(repo), target))
    throw Error('Choose a destination outside the repository and checkouts')
  const { patch, checkpoint } = await verifiedPatch(checkout, { base, tree })
  const manifest = {
    format: 1,
    project,
    requirement,
    ...checkpoint,
    sha256: createHash('sha256').update(patch).digest('hex'),
  }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 })
  await mkdir(target, { mode: 0o700 })
  try {
    await writeFile(join(target, 'changes.patch'), patch, { flag: 'wx', mode: 0o600 })
    await writeFile(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {
      flag: 'wx',
      mode: 0o600,
    })
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
  return manifest
}
