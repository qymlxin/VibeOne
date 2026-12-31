import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import { isBuiltin } from 'node:module'
import { cp, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runnerInventory, tree } from './integrity.mjs'

const source = fileURLToPath(new URL('./', import.meta.url))
const copy = async (from, to, files) => {
  await cp(from, to, {
    recursive: true,
    errorOnExist: true,
    force: false,
    mode: constants.COPYFILE_FICLONE,
  })
  await tree(to, files)
}
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))

async function emptyRepository(resource) {
  const temp = await mkdtemp(join(resource, 'init-'))
  const dir = join(resource, 'empty-repository')
  try {
    execFileSync(
      '/usr/bin/git',
      ['init', '--quiet', '--template=', '--initial-branch=main', join(temp, 'empty')],
      {
        cwd: temp,
        env: {
          HOME: temp,
          PATH: '/usr/bin:/bin',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: '/dev/null',
        },
      },
    )
    await rename(join(temp, 'empty', '.git'), dir)
    return await tree(dir)
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

// Copy both root JS distributions unchanged. Their native runtime packages
// are siblings in the build checkout and are never desktop inputs.
const official = ['@openai/codex-sdk', '@anthropic-ai/claude-agent-sdk']
export async function stageSdk(resource, root = join(source, '../../..')) {
  root = await realpath(root)
  const runner = join(resource, 'runner')
  const lock = await json(join(root, 'package-lock.json'))
  for (const id of official) {
    const relative = 'node_modules/' + id
    const from = join(root, relative)
    const spec = lock.packages[relative]
    const files = await tree(from)
    const actual = await json(join(from, 'package.json'))
    if (
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(spec?.integrity) ||
      spec.version !== actual.version ||
      id !== actual.name ||
      spec.resolved !==
        'https://registry.npmjs.org/' + id + '/-/' + id.split('/')[1] + '-' + spec.version + '.tgz'
    )
      throw Error('Unexpected SDK installation')
    await copy(from, join(runner, relative), files)
  }
  await copyFile(join(root, 'node_modules/zod/LICENSE'), join(runner, 'zod-LICENSE.txt'))
  const worker = join(runner, 'worker.cjs')
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['apps/runner/personal/worker.ts'],
    outfile: worker,
    platform: 'node',
    format: 'cjs',
    bundle: true,
    metafile: true,
    external: official,
    legalComments: 'eof',
    target: 'node22',
  })
  const paths = Object.keys(result.metafile.inputs)
  if (
    paths.some(
      (p) =>
        p !== 'clients/desktop/quick/detect.mjs' &&
        !/^apps\/runner\/(?:personal|chat)\/|^node_modules\/zod\//.test(p),
    )
  )
    throw Error('Unexpected worker input')
  const entries = Object.values(result.metafile.outputs)[0].imports
  for (const { path, kind, external } of entries) {
    if (isBuiltin(path)) continue
    if (!external || !official.includes(path) || kind !== 'dynamic-import')
      throw Error('Unexpected worker external dependency')
  }
  for (const sdk of official) {
    if (
      !entries.some((item) => item.path === sdk && item.kind === 'dynamic-import' && item.external)
    )
      throw Error('SDK must stay a lazy external dependency')
  }
  return { base: await runnerInventory(runner), scratch: await emptyRepository(resource) }
}
