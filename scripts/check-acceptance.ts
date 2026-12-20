import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'
import { verifyPackage } from './pilot-files.ts'
import { assertBinding, bindInstaller } from './acceptance-binding.ts'
import { decodeRecord, parseBuild, recordText } from '../packages/contracts/acceptance-record.ts'
import { bookLimit, type Build } from '../packages/contracts/handover.ts'

export async function checkAcceptance(page: Page, file: string, html: string) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = (name: string) => page.locator('.oa-page input[name=' + name + ']')
  const alert = page.locator('.oa-page [role=alert]')
  const tagged = !!(await page.locator('meta[name="vibeone-release"]').count())
  let scratch: string | undefined
  let release: Build
  let fingerprint: string
  try {
    if (tagged) {
      const parent = dirname(file)
      fingerprint = await verifyPackage(parent)
      release = parseBuild(JSON.parse(readFileSync(join(parent, 'manifest.json'), 'utf8')))
      assertBinding(html, release)
    } else {
      await button('现场验收').click()
      await page.getByText(/当前页面没有可用的发行标识/).waitFor()
      assert.equal(await button('进入验收').count(), 0)
      if (process.argv[2]) throw Error('Expected a bound installer from a release directory')
      // Test the same script and policy in an isolated source-only kit for local development.
      scratch = mkdtempSync(join(tmpdir(), 'vo-install-test-'))
      file = join(scratch, 'install.html')
      release = {
        format: 'io.vibeone.release.v2',
        version: '0.0.0',
        revision: 'a'.repeat(40),
        sourceFiles: 250,
      }
      fingerprint = '0'.repeat(64)
      writeFileSync(file, bindInstaller(html, release), { flag: 'wx' })
    }
    const url = pathToFileURL(file).href
    await page.goto(url + '#acceptance')
    await page.reload()
    await button('进入验收').waitFor()
    assert.equal(await button('填写演练参数').count(), 0)
    const environment = 'DEMO-ACCEPT'
    await field('environment').fill(environment)
    await field('fingerprint').fill(fingerprint)
    await button('进入验收').click()
    await page.locator('[data-check=upgrade]').click()
    await page.locator('.oa-page select').selectOption('blocked')
    await field('reviewer').fill('TEAM-QA')
    await field('evidence').fill('EV-1234')
    await field('owner').fill('OPS-3')
    await field('due').fill('2028-01-29')
    await field('reason').fill('Test note')
    await button('安装配置').click()
    await button('现场验收').click()
    assert.equal(await field('evidence').inputValue(), 'EV-1234')
    await button('记录结果').click()
    async function download(open: boolean) {
      const event = page.waitForEvent('download')
      await button(open ? '导出未结清单' : '下载完整记录').click()
      const data = await event
      assert.equal(
        data.suggestedFilename(),
        'vibeone-' +
          environment +
          '-' +
          release.revision.slice(0, 12) +
          '.acceptance' +
          (open ? '.open' : '') +
          '.json',
      )
      return readFileSync(await data.path(), 'utf8')
    }
    const open = await download(true)
    assert.doesNotMatch(open, /EV-1234|Test note|TEAM-QA/)
    assert.equal(JSON.parse(open).items.length, 16)
    const text = await download(false)
    const book = decodeRecord(text, { environment, release, fingerprint })
    assert.equal(book.entries.length, 1)
    assert.equal(book.entries[0]?.reason, 'Test note')
    const upload = page.locator('.oa-page input[type=file]')
    const select = async (data: string) =>
      upload.setInputFiles({
        name: 'existing.json',
        mimeType: 'application/json',
        buffer: Buffer.from(data),
      })
    const history = page.locator('.oa-history article')
    const invalid = [
      open,
      recordText({ ...book, environment: 'DIFFERENT' }),
      recordText({
        ...book,
        fingerprint: 'f'.repeat(64) === fingerprint ? 'e'.repeat(64) : 'f'.repeat(64),
      }),
      recordText({ ...book, release: { ...release, sourceFiles: release.sourceFiles + 1 } }),
      JSON.stringify({ exercise: true, book }),
      'x'.repeat(bookLimit + 1),
    ]
    if (release.image) {
      const arch = release.image.architecture === 'amd64' ? 'arm64' : 'amd64'
      const tag = 'vibeone:' + release.version + '-' + release.revision.slice(0, 12) + '-' + arch
      invalid.push(
        recordText({
          ...book,
          release: { ...release, image: { ...release.image, architecture: arch, tag } },
        }),
      )
    }
    for (const wrong of invalid) {
      await select(wrong)
      await alert.waitFor()
      assert.match((await alert.textContent())!, /原内容已保留/)
      assert.equal(await history.count(), 1)
    }
    await select(text)
    await button('确认载入').click()
    await page.locator('[data-check=upgrade]').click()
    assert.match((await history.textContent())!, /Test note/)
    assert.ok(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          localStorage.length === 0 &&
          sessionStorage.length === 0,
      ),
    )
    await page.reload()
    assert.equal(await field('environment').inputValue(), '')
    console.log(
      'Offline acceptance •',
      release.version,
      release.image?.architecture ?? 'source',
      '• bound identity, edit, downloads, rejection, resume and reset passed',
    )
  } finally {
    if (scratch) rmSync(scratch, { recursive: true, force: true })
  }
}
