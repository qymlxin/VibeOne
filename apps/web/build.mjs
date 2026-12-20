import { build } from 'vite'
import { writeFile } from 'node:fs/promises'
import { browserNotices, checkBrowserNotices } from '../../scripts/browser-notices.ts'

const fileName = 'THIRD_PARTY_NOTICES.json'
const { output } = await build({ build: { license: { fileName } } })
const licenses = JSON.parse(output.find((file) => file.fileName === fileName).source)
const paths = output.flatMap((item) =>
  item.type === 'chunk' ? item.moduleIds : item.originalFileNames,
)
const notices = browserNotices(paths)
checkBrowserNotices(notices, licenses)
await writeFile('dist/' + fileName, JSON.stringify(notices, null, 2) + '\n')
console.info('Third-party browser packages:', notices.length)
