import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { constants } from 'node:fs'
import {
  cp,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeManifests } from '../../../scripts/chat-node-kit.mjs'
import { lockedFiles, tree } from './integrity.mjs'

const source = fileURLToPath(new URL('./', import.meta.url))
const copy = async (from, to) => {
  await tree(from)
  await cp(from, to, {
    recursive: true,
    errorOnExist: true,
    force: false,
    mode: constants.COPYFILE_FICLONE,
  })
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

// Stage only the public, locked npm packages the current platform needs.
// SDK modules and their published runtimes stay outside the VibeOne bundle.
export async function stageSdk(resource) {
  const root = await realpath(join(source, '../../..'))
  const runner = join(resource, 'runner'),
    optionalDir = join(resource, 'optional')
  const manifest = join(optionalDir, 'manifest')
  await mkdir(manifest, { recursive: true })
  const modules = join(runner, 'node_modules')
  await mkdir(join(modules, '@openai'), { recursive: true })
  const lock = await json(join(root, 'package-lock.json'))
  for (const id of [
    '@openai/codex-sdk',
    '@openai/codex',
    '@openai/codex-' + process.platform + '-' + process.arch,
  ]) {
    const from = join(root, 'node_modules', id)
    const spec = lock.packages['node_modules/' + id]
    const actual = await json(join(from, 'package.json'))
    if (!spec.integrity || spec.version !== actual.version || (spec.name ?? id) !== actual.name)
      throw Error('Unexpected Codex installation')
    await copy(from, join(modules, id))
  }
  await copyFile(join(root, 'node_modules/zod/LICENSE'), join(resource, 'zod-LICENSE.txt'))
  const worker = join(runner, 'worker.cjs')
  const official = ['@openai/codex-sdk', '@anthropic-ai/claude-agent-sdk']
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
  if (paths.some((p) => !/^apps\/runner\/(?:personal|chat)\/|^node_modules\/zod\//.test(p)))
    throw Error('Unexpected worker input')
  const entries = Object.values(result.metafile.outputs)[0].imports
  for (const sdk of official) {
    if (
      !entries.some((item) => item.path === sdk && item.kind === 'dynamic-import' && item.external)
    )
      throw Error('SDK must stay a lazy external dependency')
  }
  const npm = join(source, 'installer/node_modules/npm')
  if (
    (await json(join(npm, 'package.json'))).version !==
    (await json(join(source, 'installer/package.json'))).dependencies.npm
  )
    throw Error('Unexpected installer version')
  await copy(npm, join(optionalDir, 'npm'))
  const claude = await claudeManifests()
  for (const [name, data] of claude) await writeFile(join(manifest, name), data, { flag: 'wx' })
  await writeFile(join(manifest, '.vibeone-claude'), '', { flag: 'wx' })
  const base = await tree(runner)
  const files = await lockedFiles(root, JSON.parse(claude.get('package-lock.json')))
  if (
    !Object.hasOwn(
      files,
      'node_modules/@anthropic-ai/claude-agent-sdk-' +
        process.platform +
        '-' +
        process.arch +
        '/claude',
    )
  )
    throw Error('Platform missing from optional SDK inventory')
  return {
    base,
    optional: await tree(optionalDir),
    complete: { ...base, ...(await tree(manifest)), ...files },
    scratch: await emptyRepository(resource),
  }
}
