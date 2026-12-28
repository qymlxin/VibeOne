import { readFileSync, constants } from 'node:fs'
import { cp, copyFile, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tree } from './integrity.mjs'
import { privateDirectory } from './lifecycle.mjs'

let bundled
export function release() {
  // The file inventory is in the trusted app archive, never in the writable
  // component directory or supplied by a web page.
  return (bundled ??= JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8')))
}

const installDir = (data) => join(privateDirectory(data), 'quick-claude-v1')
const missing = (error) => error?.code === 'ENOENT'
async function installed(data) {
  const dir = installDir(data)
  try {
    await lstat(dir)
  } catch (error) {
    if (missing(error)) return false
    throw error
  }
  privateDirectory(dir)
  const marker = await lstat(join(dir, '.vibeone-claude'))
  if (
    !marker.isFile() ||
    marker.size !== 0 ||
    marker.nlink !== 1 ||
    marker.uid !== process.getuid()
  )
    throw Error('sdk')
  return true
}

// Detection never activates a provider and does not load any SDK code.
export async function componentState(data, book = release()) {
  if (!(await installed(data))) return 'missing'
  try {
    await tree(installDir(data), book.complete)
    return 'ready'
  } catch {
    return 'repair'
  }
}

export async function resolveWorker({ data, resource, claude }, book = release()) {
  const dir = claude ? installDir(data) : join(resource, 'runner')
  if (claude && !(await installed(data))) throw Error('sdk')
  await tree(dir, claude ? book.complete : book.base)
  return join(dir, 'worker.cjs')
}

function runInstaller({ utility, cwd, home, program, signal }) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const task = utility.fork(
      program,
      [
        'ci',
        '--ignore-scripts',
        '--no-bin-links',
        '--no-audit',
        '--no-fund',
        '--include=optional',
        '--fetch-retries=1',
        '--registry=https://registry.npmjs.org/',
      ],
      {
        cwd,
        env: {
          HOME: home,
          TMPDIR: home,
          PATH: '/usr/bin:/bin',
          LANG: 'en_US.UTF-8',
          NPM_CONFIG_USERCONFIG: join(home, 'user'),
          NPM_CONFIG_GLOBALCONFIG: join(home, 'global'),
          NPM_CONFIG_CACHE: join(home, 'cache'),
          NPM_CONFIG_UPDATE_NOTIFIER: 'false',
        },
        execArgv: [],
        stdio: 'ignore',
        serviceName: 'VibeOne component installer',
      },
    )
    let ended = false
    function stop() {
      try {
        task.kill()
      } catch {
        /* The exit event completes cleanup. */
      }
    }
    function done(code) {
      if (ended) return
      ended = true
      signal.removeEventListener('abort', stop)
      if (code === 0 && !signal.aborted) resolve()
      else reject(Error('install'))
    }
    task.once('exit', done)
    task.once('error', () => done(1))
    signal.addEventListener('abort', stop, { once: true })
    task.once('spawn', () => {
      if (signal.aborted) stop()
    })
  })
}

// Only a verified fresh installation can replace a previous managed component.
// npm sees a disposable HOME, no user config, no agent key and no project path.
export async function installComponent({ data, resource, utility, signal }, book = release()) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(12 * 60 * 1000)])
  const live = installDir(data)
  const existing = await installed(data)
  const optional = join(resource, 'optional'),
    runner = join(resource, 'runner')
  await tree(optional, book.optional, deadline)
  await tree(runner, book.base, deadline)
  deadline.throwIfAborted()
  const stage = await mkdtemp(join(data, '.component-'))
  const cwd = join(stage, 'component'),
    home = join(stage, 'home'),
    previous = join(stage, 'previous')
  let saved = false
  try {
    await mkdir(home, { mode: 0o700 })
    await mkdir(cwd, { mode: 0o700 })
    for (const name of ['package.json', 'package-lock.json', '.vibeone-claude'])
      await copyFile(join(optional, 'manifest', name), join(cwd, name), constants.COPYFILE_EXCL)
    await runInstaller({
      utility,
      cwd,
      home,
      program: join(optional, 'npm', 'bin', 'npm-cli.js'),
      signal: deadline,
    })
    deadline.throwIfAborted()
    await rm(join(cwd, 'node_modules', '.package-lock.json'), { force: true })
    const codex = join('node_modules', '@openai')
    await cp(join(runner, codex), join(cwd, codex), {
      recursive: true,
      force: false,
      errorOnExist: true,
      mode: constants.COPYFILE_FICLONE,
    })
    await copyFile(join(runner, 'worker.cjs'), join(cwd, 'worker.cjs'), constants.COPYFILE_EXCL)
    await tree(cwd, book.complete, deadline)
    if (existing !== (await installed(data))) throw Error('sdk')
    deadline.throwIfAborted()
    if (existing) {
      await rename(live, previous)
      saved = true
    }
    await rename(cwd, live)
    saved = false
  } finally {
    if (saved) await rename(previous, live)
    await rm(stage, { recursive: true, force: true })
  }
}

export async function removeComponent(data) {
  if (!(await installed(data))) return
  const path = installDir(data)
  // Only the app's private optional directory with our marker can be removed.
  await rm(path, { recursive: true })
}
