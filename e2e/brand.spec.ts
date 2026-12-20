import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { privateUrl } from './urls.ts'

async function assertMark(page: Page, dark: boolean, compact = false) {
  const brand = page.getByRole('img', { name: 'VibeOne', exact: true })
  const image = brand.locator('img:visible')
  await expect(image).toHaveCount(1)
  await expect(image).toHaveCSS('filter', 'none')
  await expect(image).toHaveCSS('width', '26px')
  await expect(image).toHaveCSS('height', '26px')
  await expect
    .poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(0)
  const source = await image.getAttribute('src')
  expect(source).toBeTruthy()
  const original = readFileSync(
    'assets/brand/vibeone-stacked-mark' + (dark ? '-dark' : '') + '.svg',
    'utf8',
  )
  // Vite can inline SVG as base64, escaped text, or emit a separate file.
  const svg = source!.startsWith('data:')
    ? await (await fetch(source!)).text()
    : await (await page.request.get(new URL(source!, page.url()).href)).text()
  const shape = (value: string) =>
    value.replaceAll("'", '"').replace(/\s+/g, ' ').trim().toLowerCase()
  expect(shape(svg)).toBe(shape(original))
  const word = brand.locator('strong')
  if (compact) await expect(word).toBeHidden()
  else {
    await expect(word).toBeVisible()
    await expect(word).toHaveText('VibeOne')
    await expect(word).toHaveCSS('font-weight', '500')
    await expect(word.locator('b')).toHaveCSS('font-weight', '700')
    await expect(word.locator('b')).toHaveCSS(
      'color',
      dark ? 'rgb(156, 140, 255)' : 'rgb(91, 63, 245)',
    )
  }
}

test('the approved four-bar mark survives sign-in, compact navigation, and theme changes', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(privateUrl)
  await assertMark(page, false)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await assertMark(page, true)
  await page.goto('/#/VO/work/VO-128/overview')
  await assertMark(page, true)
  await page.getByRole('button', { name: '切换主题' }).click()
  await assertMark(page, false)
  await page.reload()
  await assertMark(page, false)
  await page.getByRole('button', { name: '折叠侧栏' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '展开侧栏' })).toBeFocused()
  await expect(page.locator('nav .brand-signature')).toBeHidden()
  await page.keyboard.press('Enter')
  await assertMark(page, false)
  await page.setViewportSize({ width: 920, height: 760 })
  await assertMark(page, false, true)
  await page.setViewportSize({ width: 320, height: 760 })
  await page.getByRole('button', { name: '返回列表' }).click()
  await page.getByRole('button', { name: '导航菜单' }).click()
  await assertMark(page, false)
  await expect(page.getByRole('button', { name: '关闭导航' })).toBeVisible()
  await page.getByRole('button', { name: '切换主题' }).click()
  await assertMark(page, true)
})
