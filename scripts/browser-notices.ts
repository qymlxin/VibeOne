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

// qrcode.react's npm tarball carries the ISC text but only references the
// bundled encoder's MIT license. Keep the upstream copy in the offline notice.
// https://github.com/zpao/qrcode.react/blob/v4.2.0/src/third-party/qrcodegen/LICENSE
const qrGeneratorLicense = `QR Code generator library (TypeScript)

Copyright (c) Project Nayuki.
https://www.nayuki.io/page/qr-code-generator-library

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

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
    if (name === 'qrcode.react' && pkg.version === '4.2.0')
      files.push({ name: 'LICENSE.qrcodegen', text: qrGeneratorLicense })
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
