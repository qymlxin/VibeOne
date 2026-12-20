import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'

const routes = [
  'work/VO-128/overview',
  'work/VO-124/overview',
  'work/VO-123/overview',
  'work/VO-127/design',
  'work/VO-125/design',
  'work/VO-128/design',
  'work/VO-128/tasks',
  'work/VO-123/agents',
  'work/VO-122/delivery',
  'work/VO-121/delivery',
  'work/VO-120/delivery',
  'work/VO-123/activity',
  'inbox',
  'reviews',
  'runs',
  'releases',
  'resources',
  'incidents',
  'members',
  'integrations',
  'install',
  'audit',
]
test('switch themes and projects, restore keyboard focus, search and navigate history', async ({
  page,
}) => {
  const { dialog, button, click } = desk(page)
  await page.goto('/#/VO/work/VO-128/overview')
  await expect(page.locator('.meta .status')).toHaveText('开发中')
  await page.keyboard.press('/')
  const search = page.getByRole('textbox', { name: '搜索标题或编号' })
  await expect(search).toBeFocused()
  await search.fill('没有匹配的文本')
  await expect(page.locator('.queue .empty')).toHaveText('没有匹配的需求')
  await page.keyboard.press('Escape')
  await expect(page.locator('.item').first()).toBeVisible()
  await click('新建')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button('新建')).toBeFocused()
  await click('查看任务')
  await expect(page.locator('.task-detail').first()).toBeVisible()
  await page.goBack()
  await expect(page.locator('.overview')).toBeVisible()
  await page.goForward()
  await expect(page.locator('.task-detail').first()).toBeVisible()
  await click('切换主题')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.project').click()
  await dialog.getByRole('button', { name: /空白项目/ }).click()
  await expect(page.locator('.queue .empty')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('订单中心')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('导航菜单')
  await page.locator('.project').click()
  await dialog.getByRole('button', { name: /星云商城/ }).click()
  await page.locator('.item').filter({ hasText: 'VO-128' }).click()
  await click('返回列表')
  await expect(page.locator('.queue')).toBeVisible()
})
test('all project surfaces fit the mobile, tablet and desktop widths', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  for (const route of routes) {
    await page.goto('/#/VO/' + route)
    await expect(page.locator('nav [aria-current=page]')).toHaveCount(1)
    await expect(page.locator('main h1')).toBeVisible()
    if (route.startsWith('work/')) {
      await expect(page.locator('.crumb code')).toHaveText(route.split('/')[1]!)
      await expect(page.locator('.tabs .selected')).toBeVisible()
    } else await expect(page.locator('main.destination')).toBeVisible()
    await expect(page.locator('main .spin')).toHaveCount(0)
    for (const width of [1440, 1280, 1024, 870, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 850 })
      if (route.startsWith('work/'))
        await expect
          .poll(
            () =>
              page.locator('.tabs .selected').evaluate((button) => {
                const row = button.parentElement!.getBoundingClientRect()
                const box = button.getBoundingClientRect()
                return box.left >= row.left - 1 && box.right <= row.right + 1
              }),
            { message: route + ' tab at ' + width },
          )
          .toBe(true)
      const overflowing = await page
        .locator(
          'main,.content,.wide-row,.overview,.shell,body,.scroll,.crumb,.section-title,.meta,.heading,.rail,.tools,.selection,.queue,.row',
        )
        .evaluateAll((nodes) =>
          nodes
            .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 2)
            .map((n) => n.className),
        )
      expect(overflowing, route + ' at ' + width).toEqual([])
    }
  }
  expect(errors).toEqual([])
})
for (const theme of ['light', 'dark'] as const) {
  test('accessible controls and contrast in ' + theme + ' mode', async ({ page }) => {
    test.setTimeout(100_000)
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const route of [...routes, 'new']) {
      if (route === 'new') {
        await page.goto('/#/VO/work')
        await desk(page).click('新建')
        await expect(page.getByRole('dialog')).toBeVisible()
      } else {
        await page.goto('/#/VO/' + route)
        await expect(page.locator('main h1')).toBeVisible()
        if (route.startsWith('work/'))
          await expect(page.locator('.crumb code')).toHaveText(route.split('/')[1]!)
        else await expect(page.locator('main.destination')).toBeVisible()
      }
      await expect(page.locator('main .spin')).toHaveCount(0)
      const report = await new AxeBuilder({ page }).analyze()
      expect
        .soft(
          report.violations.map((v) => [
            v.id,
            v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
          ]),
          route,
        )
        .toEqual([])
    }
  })
}

test('personal filter retains search and handles small widths and empty projects', async ({
  page,
}, testInfo) => {
  const { click, button, dialog } = desk(page)
  await page.goto('/#/VO/work/VO-127/overview')
  const search = page.getByRole('textbox', { name: '搜索标题或编号' })
  await search.fill('VO-12')
  await click('我负责')
  await expect(button('我负责')).toHaveAttribute('aria-pressed', 'true')
  const rows = page.locator('.item')
  await expect(rows.getByText('VO-123')).toBeVisible()
  await expect(rows.getByText('VO-127')).toHaveCount(0)
  await expect(search).toHaveValue('VO-12')
  for (const w of [1200, 870, 768, 390, 320]) {
    await page.setViewportSize({ width: w, height: 780 })
    expect(
      await page.locator('.queue .filters').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    ).toBe(true)
  }
  await expect(rows.first()).toContainText('需求负责人')
  await page.screenshot({ path: testInfo.outputPath('mine.png') })
  await rows.getByText('VO-123').click()
  await expect(page.locator('.crumb code')).toHaveText('VO-123')
  await click('返回列表')
  await expect(button('我负责')).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.locator('.project').click()
  await dialog.getByRole('button', { name: /空白项目/ }).click()
  await click('我负责')
  await expect(page.locator('.queue .empty')).toHaveText('暂无我负责的工作')
})
