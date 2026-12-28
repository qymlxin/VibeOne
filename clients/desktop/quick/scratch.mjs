import { cp, lstat, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { projectId } from './access.mjs'
import { privateDirectory } from './lifecycle.mjs'
import { tree } from './integrity.mjs'
import { release } from './components.mjs'

// This is a real empty Git repository created with an empty template at build
// time. Starting VibeOne needs neither a system Git executable nor user config.
export async function scratch(data, resource, project, book = release()) {
  if (!projectId(project)) throw Error('project')
  const projects = privateDirectory(join(privateDirectory(data), 'quick-projects'), true)
  const work = join(projects, project)
  try {
    if (
      !(await lstat(work).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      }))
    ) {
      const dir = await mkdtemp(join(projects, '.create-'))
      try {
        const template = join(resource, 'empty-repository')
        await tree(template, book.scratch)
        await cp(template, join(dir, '.git'), { recursive: true, errorOnExist: true, force: false })
        await rename(dir, work)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    const files = await readdir(privateDirectory(work))
    if (files.length !== 1 || files[0] !== '.git') throw Error()
    await tree(join(work, '.git'), book.scratch)
    return work
  } catch {
    throw Error('workspace')
  }
}
