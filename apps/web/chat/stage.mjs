import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, lstat, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { catalog, manifest } from './catalog.ts'

const web = fileURLToPath(new URL('./dist/', import.meta.url))
async function folder(path) {
  const stat = await lstat(path)
  if (!stat.isDirectory()) throw Error('Expected an ordinary directory')
}
async function file(dir, name, max) {
  const path = join(dir, name)
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > max) throw Error('Invalid App file')
  return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(path))
}
async function pack(dir) {
  await folder(dir)
  const meta = manifest.parse(JSON.parse(await file(dir, 'plugin.json', 16384)))
  const source = await file(dir, meta.app, 256 * 1024)
  const out = await build({
    stdin: { contents: source, loader: 'js' },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'definition',
    banner: { js: '(()=>{' },
    footer: { js: 'document.currentScript.chatDefinition=definition.default;})();' },
    target: 'es2022',
    logLevel: 'silent',
    plugins: [
      {
        name: 'standalone',
        setup(ctx) {
          ctx.onResolve({ filter: /.*/ }, () => ({
            errors: [{ text: 'Use a standalone App module' }],
          }))
        },
      },
    ],
  })
  if (out.warnings.length) throw Error('Cannot package App with warnings')
  const bytes = out.outputFiles[0].contents
  const digest = createHash('sha256').update(bytes).digest('hex')
  return { meta: { manifest: meta, digest }, bytes }
}
export async function stage(directories, project = null, root = web) {
  const assets = join(root, 'assets'),
    apps = join(assets, 'apps')
  await folder(root)
  await folder(assets)
  const bundles = await Promise.all(directories.map(pack))
  const index = catalog.parse({ apps: bundles.map((b) => b.meta), project })
  await mkdir(apps, { recursive: true })
  await folder(apps)
  for (const { bytes, meta } of bundles) {
    const path = join(apps, meta.digest + '.mjs')
    try {
      await writeFile(path, bytes, { flag: 'wx' })
    } catch (e) {
      if (
        e.code !== 'EEXIST' ||
        !(await lstat(path)).isFile() ||
        !Buffer.from(bytes).equals(await readFile(path))
      )
        throw e
    }
  }
  const tmp = join(apps, '.catalog-' + randomUUID())
  await writeFile(tmp, JSON.stringify(index) + '\n', { flag: 'wx' })
  await rename(tmp, join(apps, 'catalog.json'))
  return index
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.slice(2)
  let project = null
  if (dirs[0] === '--project') {
    dirs.shift()
    project = dirs.shift() ?? ''
  }
  const index = await stage(dirs, project)
  console.log('Published chat Apps:', index.apps.length)
}
