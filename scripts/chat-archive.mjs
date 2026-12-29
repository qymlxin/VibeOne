// Build in a private directory. Only the named executables and reviewed assets enter the tar.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkKit, populateKit } from './chat-catalog-kit.mjs'
import { prepareNodeKit } from './chat-node-kit.mjs'
import { packages, writeChecksum } from './release-files.mjs'

const guides = fileURLToPath(new URL('../deploy/chat/unix/', import.meta.url))
const groups = {
  local: ['vibeone-local'],
  server: ['chat-host'],
  tools: ['vibeone-history-import', 'vibeone-chat'],
}

async function checkWeb(web) {
  await checkKit(web)
  const accepted = new Set(['index.html', 'THIRD_PARTY_NOTICES.json'])
  for (const path of await readdir(web, { recursive: true })) {
    if (path === 'assets' || path === 'assets/apps') continue
    const stat = await lstat(join(web, path))
    if (
      !stat.isFile() ||
      !stat.size ||
      stat.nlink !== 1 ||
      !(
        accepted.delete(path) ||
        path === 'assets/apps/catalog.json' ||
        /^assets\/[a-zA-Z0-9_-]+\.(?:css|js|svg|wasm|woff2)$/.test(path)
      )
    )
      throw Error('Unreviewed web input: ' + path)
  }
  if (accepted.size) throw Error('Missing web input')
}

export async function packageHosts({ binaries, web, out }) {
  if (!['darwin', 'linux'].includes(process.platform)) throw Error('Use a Unix build host')
  if (existsSync(out)) throw Error('Choose a new output directory: ' + out)
  const system = process.platform === 'linux' ? 'Linux' : 'Darwin'
  const filename =
    system === 'Linux' && process.arch === 'x64'
      ? packages.linux
      : 'VibeOne-' + system + '-' + process.arch + '.tar.gz'
  const folder = filename.slice(0, -'.tar.gz'.length)
  await checkWeb(web)
  const build = await mkdtemp(join(tmpdir(), 'vo-unix-'))
  const root = join(build, folder)
  let staging
  try {
    await mkdir(root)
    for (const guide of ['README.md', 'README.zh-CN.md'])
      await copyFile(join(guides, guide), join(root, guide))
    for (const [group, names] of Object.entries(groups)) {
      const dir = join(root, group)
      await mkdir(dir)
      for (const name of names) {
        const stat = await lstat(binaries[name])
        if (!stat.isFile() || !stat.size || !(stat.mode & 0o100))
          throw Error('Expected an executable: ' + name)
        await copyFile(binaries[name], join(dir, name))
      }
    }
    const agent = join(root, 'agent')
    await mkdir(agent)
    await prepareNodeKit(agent)
    const local = join(root, 'local/web')
    const server = join(root, 'server/web')
    await cp(web, local, { recursive: true })
    await cp(web, server, { recursive: true })
    await populateKit(local)
    // Candidate only. Never install it in the server web build.
    await cp(join(local, 'assets/apps'), join(root, 'plugins/apps'), { recursive: true })
    await checkWeb(server)
    await checkWeb(web)

    await mkdir(dirname(out), { recursive: true })
    staging = await mkdtemp(join(dirname(out), '.archive-'))
    const file = join(staging, filename)
    execFileSync('tar', ['-czf', file, '-C', build, folder], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    })
    await writeChecksum(file)
    await rename(staging, out)
    return join(out, filename)
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true })
    await rm(build, { recursive: true, force: true })
  }
}
