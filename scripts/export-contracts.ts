import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { contracts } from './contracts.ts'

const { values } = parseArgs({
  options: { dir: { type: 'string', default: '.vibeone/contracts' } },
})
const root = resolve(values.dir)
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string }
const documents = contracts(version)
mkdirSync(dirname(root), { recursive: true, mode: 0o700 })
mkdirSync(root, { mode: 0o700 })
for (const [name, document] of Object.entries(documents)) {
  writeFileSync(join(root, name), JSON.stringify(document, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  })
  console.info('Exported', join(root, name))
}
