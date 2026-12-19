import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'

const base = privateUrl + '/api/projects/NOTICE/'
const commands = base + 'commands'
const notices = base + 'notifications'
const url = privateUrl + '/#/NOTICE/notifications'
async function send(page: Page, data: unknown, who = 'PRODUCT') {
  const result = await page.request.post(commands, {
    headers: {
      authorization: 'Bearer ' + testKey('USER_NOTICE_' + who),
      'idempotency-key': randomUUID(),
    },
    data,
  })
  expect(result.status()).toBe(200)
  return (await result.json()).id as string
}
function create(page: Page, title: string, urgent = false, owner = 'notice_product') {
  return send(page, {
    type: 'requirement.create',
    items: [],
    questions: urgent ? ['请确认统计范围'] : [],
    value: {
      title,
      owner,
      description: '需要一份跨门店汇总报表',
      priority: 1,
      criteria: ['可核对原单'],
      due: urgent ? '2022-02-10' : undefined,
    },
  })
}
async function login(page: Page, who: string) {
  const { click } = desk(page)
  await page.goto(url)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_NOTICE_' + who))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('我的通知')
}
async function scan(page: Page, selector = '.nt-list') {
  const result = await new AxeBuilder({ page }).include(selector).analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}
async function fit(page: Page) {
  const overflow = await page
    .locator(
      'main,.content,.nt-list,.nt-row,.nt-open,.nt-main,.nt-when,.nt-controls,.dialog,.nt-confirm',
    )
    .evaluateAll((all) =>
      all.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
}
test('a shared project plan can change during filtered bulk acknowledgment without swallowing new arrivals', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  for (let i = 0; i < 21; i++) await create(page, '按门店汇总 ' + i, i === 0)
  await login(page, 'PRODUCT')
  const rows = page.locator('.nt-row')
  const inbox = page.locator('nav').getByRole('button', { name: /我的通知/ })
  await expect(inbox).toHaveAccessibleName('我的通知 23')
  await expect(rows).toHaveCount(20)
  await click('下一页')
  await expect(rows).toHaveCount(3)
  await expect(rows.filter({ hasText: '已逾期' })).toHaveCount(1)
  await click('上一页')
  const top = rows.first()
  await top.locator('.nt-mark').focus()
  await page.keyboard.press('Space')
  await expect(button('未读 22')).toBeVisible()
  await expect(top.locator('.nt-open')).toBeFocused()
  await expect(top.locator('.nt-state')).toHaveText('已读')
  await click('未读 22')
  await page.getByLabel('通知来源').selectOption('clarification')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('1 个问题')
  await click('全部已读')
  await expect(dialog).toContainText('22 条')
  await page.keyboard.press('Escape')
  await expect(button('全部已读')).toBeFocused()
  await click('全部已读')
  const later = await create(page, '新到的门店核对单')
  await page.setViewportSize({ width: 320, height: 710 })
  await fit(page)
  await scan(page, '.dialog')
  await page.screenshot({ path: info.outputPath('notification-confirm.png') })
  await click('确认已读')
  await expect(dialog).not.toBeVisible()
  await expect(button('未读 1')).toBeVisible()
  await expect(rows).toHaveCount(0)
  await page.getByLabel('通知来源').selectOption('all')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('新到的门店核对单')
  await rows.first().locator('.nt-open').click()
  await expect(page).toHaveURL(privateUrl + '/#/NOTICE/work/' + later + '/overview')
  await expect(page.locator('.crumb code')).toHaveText(later)
  await page.goBack()
  await expect(button('未读 0')).toBeVisible()
  await page.reload()
  await expect(button('全部已读')).toBeDisabled()
  await click('未读 0')
  await expect(page.locator('.nt-empty')).toContainText('没有未读通知')
  await click('导航菜单')
  await page.locator('.project').click()
  await dialog.getByRole('button', { name: /静默项目/ }).click()
  await expect(page.locator('.queue .empty')).toBeVisible()
  await click('导航菜单')
  await click('我的通知')
  await expect(page.locator('.nt-empty')).toContainText('暂无通知')
  await expect(page.locator('main')).not.toContainText('门店')
  expect(errors).toEqual([])
})
test('a viewer follows another member, recovers from failed reads and opens the original activity', async ({
  page,
}) => {
  const { click, button } = desk(page)
  const id = await create(page, '查看客户报表')
  await send(page, { type: 'favorite.set', id, active: true }, 'VIEWER')
  const note = '只在需求动态里显示的原文'
  await send(page, { type: 'comment.add', id, text: note })
  await page.route(
    notices + '**',
    (route) => route.fulfill({ status: 503, json: { message: '重试' } }),
    { times: 1 },
  )
  await login(page, 'VIEWER')
  await expect(page.getByRole('alert')).toContainText('暂停标记')
  await expect(button('全部已读')).toBeDisabled()
  await click('重新加载')
  const row = page.locator('.nt-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('陆经理')
  await expect(row).not.toContainText(note)
  await page.route(
    commands,
    (route) => route.fulfill({ status: 503, json: { message: '本次操作未写入' } }),
    { times: 1 },
  )
  await row.locator('.nt-mark').click()
  await expect(page.getByRole('alert')).toContainText('未写入')
  await expect(button('未读 1')).toBeVisible()
  await row.locator('.nt-open').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(privateUrl + '/#/NOTICE/work/' + id + '/activity')
  await expect(page.locator('main')).toContainText(note)
  await page.goBack()
  await expect(button('未读 0')).toBeVisible()
  await expect(row.locator('.nt-state')).toHaveText('已读')
})
test('another tab sees the private receipt through the workspace poll with no project event', async ({
  page,
  context,
}) => {
  const id = await create(page, '跨页同步')
  await send(page, { type: 'favorite.set', id, active: true }, 'READER')
  await send(page, { type: 'comment.add', id, text: '请检查' })
  await login(page, 'READER')
  const second = await context.newPage()
  await second.goto(url)
  await expect(second.locator('.nt-state')).toHaveText('未读')
  await page.locator('.nt-mark').first().click()
  await expect(page.locator('.nt-state').first()).toHaveText('已读')
  await second.bringToFront()
  await expect(second.locator('.nt-state')).toHaveText('已读', { timeout: 12000 })
  await expect(desk(second).button('未读 0')).toBeVisible()
  await second.close()
})
test('demo supports every source, both themes, mobile widths and the existing review controls', async ({
  page,
}, info) => {
  const { click } = desk(page)
  await page.goto('/#/VO/notifications')
  await expect(page.locator('h1')).toHaveText('我的通知')
  await expect(page.locator('.nt-row').first()).toBeVisible()
  const reason = page.getByLabel('通知来源')
  for (const kind of [
    'assignment',
    'deadline',
    'review',
    'clarification',
    'incident',
    'following',
    'all',
  ]) {
    await reason.selectOption(kind)
    await expect(page.locator('.nt-row').first()).toBeVisible()
  }
  await page.setViewportSize({ width: 1440, height: 940 })
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('notification-demo.png') })
  await click('切换主题')
  for (const width of [1024, 860, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await fit(page)
  }
  await scan(page)
  await page.screenshot({ path: info.outputPath('notification-mobile.png') })
  await reason.selectOption('review')
  const review = page.locator('.nt-open').filter({ hasText: 'VO-127' })
  await review.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/VO\/work\/VO-127\/design$/)
  await expect(page.locator('.crumb code')).toHaveText('VO-127')
})
test('a cached reminder with a stale UTC revision refreshes even at the same unread count', async ({
  page,
}) => {
  let pages = 0
  const api = '**/api/projects/VO/notifications?**'
  await page.route(api, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    if (++pages === 1) {
      json.revision = '0'.repeat(64)
      json.items[0].title = '过期提醒'
    }
    await route.fulfill({ response, json })
  })
  await page.goto('/#/VO/notifications')
  await expect(page.locator('.nt-row').first()).toBeVisible()
  await expect.poll(() => pages).toBe(2)
  await expect(page.locator('.nt-row').first()).not.toContainText('过期提醒')
  await expect(page.locator('.nt-state').first()).toBeVisible()
})
