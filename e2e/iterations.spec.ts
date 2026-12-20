import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { randomUUID } from 'node:crypto'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { freshUrl, privateUrl } from './urls.ts'

const base = privateUrl + '/api/projects/PLAN/'
function date(days: number) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
}
async function enter(page: Page, role: string, path = 'iterations') {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/PLAN/' + path)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_PLAN_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('迭代计划')
}
async function scan(page: Page, selector = '.it-board') {
  const result = await new AxeBuilder({ page }).include(selector).analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}
async function fit(page: Page) {
  const bad = await page
    .locator(
      'main,.content,.it-board,.it-item,.it-open,.dialog,.form-fields,.it-dates,.it-header,.it-refine,.it-summary,.it-picker,.it-decision',
    )
    .evaluateAll((elements) =>
      elements.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    )
  expect(bad).toEqual([])
}
async function send(page: Page, data: unknown, as = 'ADMIN', status = 200) {
  const res = await page.request.post(base + 'commands', {
    headers: {
      Authorization: 'Bearer ' + testKey('USER_PLAN_' + as),
      'Idempotency-Key': randomUUID(),
    },
    data,
  })
  expect(res.status()).toBe(status)
  return await res.json()
}
const value = { name: '下期安排', goal: '付费流程联调', start: date(4), end: date(11) }
const requirement = {
  title: '待排期任务',
  description: '需要一个测试流程。',
  owner: 'plan_product',
  priority: 2,
  criteria: ['可以通过'],
  due: date(-1),
}

test('product schedules across pages, follows requirements and moves unfinished work on closure', async ({
  page,
}, info) => {
  const { button, click, fill, dialog, submit, choose } = desk(page)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const target = await send(page, { type: 'iteration.create', value })
  for (let n = 1; n <= 21; n++)
    await send(page, {
      type: 'requirement.create',
      items: [],
      value: { ...requirement, title: '渠道验证 ' + n },
      questions: n === 1 ? ['测试是本机部署吗？'] : [],
    })
  await enter(page, 'PRODUCT')
  await expect(page.locator('.it-summary')).toHaveCount(1)
  await scan(page)
  await button('新建迭代').focus()
  await page.keyboard.press('Enter')
  await fill('name', value.name)
  await fill('goal', '款项回流')
  await fill('start', date(-4))
  await fill('end', date(-6))
  await expect(button('创建迭代')).toBeDisabled()
  await fill('end', date(3))
  await click('创建迭代')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByLabel('交付目标')).toHaveValue('款项回流')
  await fill('name', '本期交付')
  await submit('创建迭代')
  await expect(page.locator('.it-empty')).toContainText('尚未排入')
  const path = page.url()
  await click('调整迭代')
  await fill('goal', '支付链路回归')
  await submit('保存调整')
  await expect(page.locator('.it-milestone')).toContainText('支付链路回归')
  await click('排入需求')
  await expect(dialog.getByRole('checkbox')).toHaveCount(20)
  await scan(page, '.dialog')
  await dialog.getByRole('checkbox').first().check()
  await click('下一页')
  await expect(dialog.getByRole('checkbox')).toHaveCount(1)
  await dialog.getByRole('checkbox').first().check()
  await click('查看已选')
  await expect(dialog.getByRole('checkbox')).toHaveCount(2)
  await submit('确认排入 (2)')
  await expect(page.locator('.it-item')).toHaveCount(2)
  await expect(button('排入需求')).toBeFocused()
  await click('有阻塞 1')
  await expect(page.locator('.it-open')).toHaveCount(1)
  await page.locator('.it-open').first().click()
  await expect(page).toHaveURL(/#\/PLAN\/work\/PLAN-1\/overview$/)
  await expect(page.locator('.iteration-link')).toContainText('本期交付')
  await page.locator('.iteration-link').click()
  await expect(page).toHaveURL(path)
  await page.reload()
  await expect(button('已逾期 2')).toBeVisible()
  await scan(page)
  await page.screenshot({ path: info.outputPath('iterations-wide.png') })
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 730 })
  await fit(page)
  await scan(page)
  await click('调整排期 PLAN-21')
  await choose('destination', 'backlog')
  await fill('reason', '范围推迟')
  await fit(page)
  await submit('确认调整')
  await expect(page.locator('.it-item')).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('iterations-narrow.png') })
  await click('结项')
  await expect(button('确认结项')).toBeDisabled()
  await choose('destination', target.id)
  await fill('reason', '需要实机环境')
  await expect(dialog).toContainText('将由 0 项变为 1 项')
  await fit(page)
  await scan(page, '.dialog')
  await submit('确认结项')
  await expect(page.locator('.it-closed')).toContainText('需要实机环境')
  await expect(button('结项')).toHaveCount(0)
  await fit(page)
  await page.locator('.it-closed button').click()
  await expect(page.locator('.it-item')).toContainText('PLAN-1')
  await click('全部迭代')
  await click('结项记录 1')
  await expect(page.locator('.it-summary')).toContainText('本期交付')
  await page.locator('.it-summary').click()
  await expect(page.locator('.it-closed')).toContainText('转入')
  await page.goBack()
  await expect(page).toHaveURL(/iterations\/history$/)
  expect(errors).toEqual([])
})

test('private project viewer can read a schedule and direct URLs without gaining write access', async ({
  page,
}) => {
  const plan = await send(page, {
    type: 'iteration.create',
    value: { ...value, name: '只读里程碑', start: value.end },
  })
  await send(page, { type: 'iteration.update', ...plan, value }, 'VIEWER', 403)
  await enter(page, 'VIEWER', 'iterations/' + plan.id)
  await expect(page.locator('.it-milestone')).toContainText('里程碑')
  for (const name of ['调整迭代', '结项', '排入需求'])
    await expect(desk(page).button(name)).toHaveCount(0)
  await desk(page).click('全部迭代')
  await expect(desk(page).button('新建迭代')).toHaveCount(0)
  await page.goto(privateUrl + '/#/PLAN/iterations/backlog')
  await expect(page.getByText('迭代编号无效。')).toBeVisible()
  await desk(page).click('返回迭代列表')
  await expect(page.locator('.it-board')).toBeVisible()
})

test('stale revisions, responses and failures do not silently submit another scope', async ({
  page,
}) => {
  const { dialog, click, fill, button } = desk(page)
  const plan = await send(page, { type: 'iteration.create', value: { ...value, name: '冲突演练' } })
  const item = await send(page, {
    type: 'requirement.create',
    value: { ...requirement, title: '排期冲突演练' },
    items: [],
  })
  let fail = true
  await page.route('**/api/projects/PLAN/iterations/backlog?*', (route) =>
    fail ? route.fulfill({ status: 503, body: '{}' }) : route.continue(),
  )
  await enter(page, 'ADMIN', 'iterations/' + plan.id)
  await click('排入需求')
  await expect(dialog.getByRole('alert')).toContainText('暂停提交')
  fail = false
  await click('重试')
  await dialog.getByLabel('搜索待排期需求').fill('排期冲突演练')
  await expect(dialog.getByRole('checkbox')).toHaveCount(1)
  await dialog.getByRole('checkbox').first().check()
  await send(page, {
    type: 'requirement.update',
    id: item.id,
    version: item.version,
    value: { ...requirement, title: '已被修改的需求' },
  })
  await click('确认排入 (1)')
  await expect(dialog.getByRole('alert')).toContainText('内容已更新')
  await click('取消')
  await expect(page.locator('.it-empty')).toBeVisible()
  await click('调整迭代')
  await fill('goal', '待确认的调整')
  await send(page, { type: 'iteration.update', ...plan, value: { ...value, name: '同步修改' } })
  await click('保存调整')
  await expect(dialog.getByRole('alert').first()).toBeVisible()
  await expect(dialog.getByLabel('交付目标')).toHaveValue('待确认的调整')
  await expect(button('保存调整')).toBeDisabled()
  await click('取消')
  await expect(page.locator('.it-milestone')).toContainText('同步修改')
})

test('the fresh demo leaves work to schedule and links an active iteration to the original requirement', async ({
  page,
}, info) => {
  const { click, button } = desk(page)
  await page.goto(freshUrl + '/#/VO/work/VO-128/overview')
  await expect(page.locator('.iteration-link')).toContainText('订单体验')
  await page.locator('.iteration-link').click()
  await expect(page).toHaveURL(/#\/VO\/iterations\/[a-z0-9-]+$/)
  await expect(page.getByRole('progressbar', { name: '交付进度' })).toHaveAttribute(
    'aria-valuetext',
    '1 / 6',
  )
  await expect(page.locator('.it-item')).toHaveCount(6)
  await expect(button('有阻塞 2')).toBeVisible()
  await page.screenshot({ path: info.outputPath('planning-demo.png') })
  await scan(page)
  await click('全部迭代')
  await expect(page.locator('.it-summary')).toHaveCount(2)
  await page.setViewportSize({ width: 320, height: 800 })
  await fit(page)
  await page.getByRole('button', { name: /商户工作台 · 第 13 期/ }).click()
  await click('排入需求')
  await expect(page.getByRole('checkbox')).toHaveCount(3)
  await fit(page)
  await page.keyboard.press('Escape')
  await expect(button('排入需求')).toBeFocused()
})

test('a project administrator opts into iteration events and installs a credential-free draft on the host', async ({
  page,
}) => {
  const { click, dialog, fill, submit, button } = desk(page)
  await enter(page, 'ADMIN')
  await click('集成与插件')
  await click('配置接入')
  await page.getByLabel('搜索接入项').fill('事件订阅')
  await click('添加事件订阅')
  await fill('id', 'calendar')
  await fill('name', '团队日历')
  await fill('url', 'https://hooks.example/calendar')
  const checkbox = (name: string) => dialog.getByRole('checkbox', { name, exact: true })
  await expect(checkbox('迭代计划')).not.toBeChecked()
  for (const name of ['发布', '事件']) {
    await expect(checkbox(name)).toBeChecked()
    await checkbox(name).uncheck()
  }
  await dialog.locator('button[type=submit]').click()
  await expect(dialog.getByRole('alert')).toContainText('订阅事件')
  await checkbox('迭代计划').focus()
  await page.keyboard.press('Space')
  await expect(checkbox('迭代计划')).toBeChecked()
  await page.setViewportSize({ width: 320, height: 720 })
  await fit(page)
  await scan(page, '.dialog')
  await submit('加入方案')
  await click('核对方案 1')
  await page.locator('.connection-review details summary').first().click()
  await expect(page.locator('.connection-review dd').last()).toHaveText('iteration')
  await expect(button('下载接入方案')).toBeDisabled()
  await page.getByLabel('我已核对变更范围与目标').check()
  const file = page.waitForEvent('download')
  await click('下载接入方案')
  const download = await file
  const text = readFileSync(await download.path(), 'utf8')
  await download.delete()
  const plan = normalizePlan(JSON.parse(text))
  expect(plan.project).toBe('PLAN')
  expect(plan.changes[0]?.values.events).toEqual('iteration')
  expect(text).not.toMatch(/test-only|PLAN_ADMIN|signingKey|secret/)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-host-'))
  try {
    const from = join(root, download.suggestedFilename())
    writeFileSync(from, text)
    const directory = join(root, 'instance')
    const paths = initialize({ project: 'PLAN', name: '迭代试验', owner: '周助理', directory })
    const review = planChanges(directory, { from })
    expect(review.issues).toEqual([])
    expect(review.credentials).toHaveLength(1)
    expect(review.policies).toEqual([{ key: 'subscription/calendar', after: ['iteration'] }])
    await expect(page.locator('.connection-review')).toContainText(review.credentials[0]!.name)
    activateChanges(directory, { from }, review.approval)
    const installed = fromFile(paths.config, paths.secrets)
    const subscriptions = installed.projects[0]!.subscriptions
    expect(subscriptions).toHaveLength(1)
    expect(subscriptions[0]?.events).toEqual(['iteration'])
    expect(subscriptions[0]?.id).toBe('calendar')
    const signingKey = installed.secret(subscriptions[0]!.signingKey)
    expect(signingKey.length).toBeGreaterThanOrEqual(32)
    expect(text).not.toContain(signingKey)
    expect(() => planChanges(directory, { from })).toThrow(/配置版次已变化/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
