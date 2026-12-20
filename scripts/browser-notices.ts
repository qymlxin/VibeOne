import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

type Notice = {
  name: string
  version: string
  identifier: string
  files: { name: string; text: string }[]
}
type Metadata = {
  inputs: Record<string, { imports: { kind: string; path: string }[] }>
  outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }>
}

// Inlined fonts are charged to their owner stylesheet by esbuild.
export function contributingInputs(meta: Metadata) {
  const paths = new Set<string>()
  for (const output of Object.values(meta.outputs)) {
    for (const [file, info] of Object.entries(output.inputs)) {
      if (info.bytesInOutput <= 0) continue
      paths.add(file)
      for (const item of meta.inputs[file]?.imports ?? [])
        if (item.kind === 'url-token') paths.add(item.path)
    }
  }
  return [...paths]
}

function regularText(file: string) {
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 1024 * 1024 || realpathSync(file) !== resolve(file))
    throw Error('Unexpected package notice file')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file))
  if (!text.trim() || text.includes('\0')) throw Error('Empty or binary package notice')
  return text
}

export function browserNotices(paths: string[], root = process.cwd()) {
  const dirs = new Map<string, string>()
  for (const id of paths) {
    if (id.startsWith('\0')) continue
    const path = id.split('?')[0]!.replaceAll('\\', '/')
    if (!path.includes('node_modules/')) continue
    const match = /^((?:.*\/)?node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(path)
    if (!match || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(match[2]!))
      throw Error('Unknown browser package path')
    dirs.set(resolve(root, match[1]!), match[2]!)
  }
  const result = new Map<string, Notice>()
  for (const [dir, name] of dirs) {
    const pkg = JSON.parse(regularText(join(dir, 'package.json')))
    if (
      name !== pkg.name ||
      typeof pkg.version !== 'string' ||
      !pkg.version ||
      typeof pkg.license !== 'string' ||
      !pkg.license.trim()
    )
      throw Error('Missing browser package identity for ' + name)
    const files = readdirSync(dir)
      .filter((f) =>
        /^(?:licen[sc]e|copyright(?:notice)?|copying|notice)(?:[._-][\w.-]+)?$/i.test(f),
      )
      .sort()
      .map((file) => ({ name: file, text: regularText(join(dir, file)) }))
    if (!files.some((f) => /^(?:licen[sc]e|copying)/i.test(f.name)))
      throw Error('Missing license text for ' + name)
    const notice = { name, version: pkg.version, identifier: pkg.license, files }
    const key = name + '@' + pkg.version
    if (result.has(key) && !isDeepStrictEqual(result.get(key), notice))
      throw Error('Conflicting notices for ' + key)
    result.set(key, notice)
  }
  return [...result.keys()].sort().map((key) => result.get(key)!)
}

export function checkBrowserNotices(
  notices: Notice[],
  vite: { name: string; version: string; text?: string }[] = [],
) {
  for (const name of [
    'react',
    'react-dom',
    'lucide-react',
    '@fontsource-variable/manrope',
    '@fontsource-variable/jetbrains-mono',
  ])
    if (!notices.some((item) => item.name === name))
      throw Error('Missing browser attribution for ' + name)
  for (const entry of vite) {
    const notice = notices.find(
      (item) => item.name === entry.name && item.version === entry.version,
    )
    if (!notice || !notice.files.some((file) => file.text.trim() === entry.text?.trim()))
      throw Error('Vite attribution mismatch for ' + entry.name)
  }
}

export function inlineNotices(notices: Notice[]) {
  // The HTML parser recognizes an end tag even inside a JSON string.
  const encoded = JSON.stringify(notices).replaceAll('<', '\\u003c')
  return '<script type="application/json" id="third-party-notices">' + encoded + '</script>'
}
