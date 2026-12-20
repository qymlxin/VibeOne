import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, planTasks, testKey } from '../tests/fixtures.ts'
import type { IterationReport } from '../packages/contracts/iterations.ts'
import type { TaskSuggestion } from '../packages/contracts/model.ts'
import { desk } from './support.ts'
import { freshUrl, privateUrl } from './urls.ts'

const api = privateUrl + '/api/projects/STAFF/'
const root = privateUrl + '/#/STAFF/'
const route = (id: string) => root + 'iterations/' + id
const key = (role: string) => testKey('USER_STAFF_' + role)
async function login(page: Page, role: string, id: string) {
  const { click } = desk(page)
  await page.goto(route(id))
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(key(role))
  await click('登录')
  await expect(page.locator('main h1')).toBeVisible()
}
type Ref = { id: string; version: number }
async function command(page: Page, data: object): Promise<Ref> {
  const res = await page.request.post(api + 'commands', {
    headers: { Authorization: 'Bearer ' + key('ADMIN'), 'Idempotency-Key': randomUUID() },
    data,
  })
  expect(res.status(), await res.text()).toBe(200)
  const { id, version } = await res.json()
  return { id, version }
}
function create(page: Page, title: string) {
  return command(page, {
    type: 'requirement.create',
    items: [],
    value: { ...sampleBrief, title, owner: 'staff_product' },
  })
}
async function build(
  page: Page,
  title: string,
  items: TaskSuggestion[] = planTasks,
  designOnly = false,
) {
  let ref = await create(page, title)
  const act = async (type: string, data: object = {}) => {
    ref = await command(page, { type, ...ref, ...data })
  }
  const approve = () => act('review.decide', { outcome: 'approve', reason: '方案可用' })
  await act('requirement.confirm')
  await act('design.save', { value: sampleDesign })
  await act('task.import', { items, owner: 'staff_dev' })
  if (designOnly) return ref
  await act('review.submit')
  await approve()
  return ref
}
async function fit(page: Page) {
  const overflows = await page
    .locator(
      'main,.content,.it-board,.it-item,.it-open,.dialog,.form-fields,.actions,.wl-strip,.wl-signals,.wl-rows,.wl-member,.wl-view,.wl-load,.wl-toolbar,.wl-close,.wl-limit label,.wl-work',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1)
        .map((n) => [n.className, n.scrollWidth, n.clientWidth]),
    )
  expect(overflows).toEqual([])
}
async function scan(page: Page, selector = '.dialog') {
  const report = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

async function makePlan(page: Page, name: string, items: Ref[] = []) {
  const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  const result = await command(page, {
    type: 'iteration.create',
    value: {
      name,
      goal: '订单与账单导出支持按门店筛选，保留导出记录以便复核。',
      start: date(-1),
      end: date(10),
    },
  })
  return items.length ? command(page, { type: 'iteration.add', ...result, items }) : result
}
async function read(page: Page, plan: Ref): Promise<IterationReport> {
  const response = await page.request.get(api + 'iterations/' + plan.id, {
    headers: { Authorization: 'Bearer ' + key('ADMIN') },
  })
  expect(response.status(), await response.text()).toBe(200)
  return response.json()
}

const editor = '设置上限 韩旭 staff_dev'
const adjust = '调整上限 韩旭 staff_dev'
const label = '本期未完成任务数参考上限'
const summary = '.wl-strip'
const developer = '[data-member="view/staff_dev"]'
const taskPath = (ref: Ref, n: number) => root + 'work/' + ref.id + '/tasks/T-' + n
function observe(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

test('product plans before assignment, recovers the same committed request and follows an exact task by keyboard', async ({
  page,
}, info) => {
  const errors = observe(page)
  const plan = await makePlan(page, '退款与对账 · 第 12 期')
  const { button, click, dialog } = desk(page)
  await login(page, 'PRODUCT', plan.id)
  const strip = page.locator(summary)
  await expect(strip).toContainText('未完成任务 0')
  await button('查看分工').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('本期暂无分工')
  const people = dialog.getByLabel('选择成员范围')
  await people.selectOption('all')
  await expect(dialog.locator('.wl-member')).toHaveCount(2)
  await expect(dialog.locator(developer)).toBeDisabled()
  await expect(dialog).not.toContainText('staff_product')
  await dialog.getByLabel('搜索成员').fill('韩')
  await expect(dialog.locator('.wl-member')).toHaveCount(1)
  await button(editor).focus()
  await page.keyboard.press('Enter')
  const input = dialog.getByLabel(label)
  const reason = dialog.getByLabel('调整原因')
  await expect(input).toBeFocused()
  await input.fill('2.5')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(button('保存上限')).toBeDisabled()
  await input.fill('1')
  await reason.fill('本期兼顾值班')
  await reason.press('Enter')
  await expect(button('保存上限')).toBeEnabled()
  await scan(page)
  const writes: object[] = []
  await page.route(api + 'commands', async (interception) => {
    const request = interception.request()
    if (request.postDataJSON().type !== 'iteration.capacity') return interception.continue()
    writes.push({ key: request.headers()['idempotency-key'], payload: request.postDataJSON() })
    if (writes.length > 1) return interception.continue()
    expect((await interception.fetch()).status()).toBe(200)
    await interception.abort('failed')
  })
  await click('保存上限')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(reason).toBeDisabled()
  await click('原样重试')
  await expect(dialog).toBeHidden()
  expect(writes).toHaveLength(2)
  expect(writes[0]).toEqual(writes[1])
  const saved = await read(page, plan)
  expect(saved.plan.version).toBe(plan.version + 1)
  expect(saved.workload?.people).toBe(1)
  expect(saved.workload?.over).toBe(0)
  const large = await build(
    page,
    '按门店导出对账明细',
    Array.from({ length: 14 }, (_, i) => ({
      title: i === 13 ? '账单下载记录' : '门店导出验证 ' + (i + 1),
      role: 'backend',
      after: i ? [0] : [],
    })),
  )
  const plain = await create(page, '退款明细自助查询')
  await command(page, {
    type: 'iteration.add',
    id: plan.id,
    version: saved.plan.version,
    items: [large, plain],
  })
  await page.reload()
  await expect(strip).toContainText('未完成任务 14')
  await expect(strip).toContainText('1 人超出上限')
  await expect(strip).toContainText('未拆需求 1')
  await scan(page, summary)
  await fit(page)
  await page.screenshot({ path: info.outputPath('wl-desktop.png') })
  await click('查看分工')
  await people.selectOption('over')
  await expect(dialog.locator(developer)).toContainText('超出 13 项')
  await expect(dialog.locator(developer)).toContainText('等前置 13')
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-members.png') })
  await dialog.locator(developer).focus()
  await page.keyboard.press('Enter')
  const scope = dialog.getByLabel('选择任务范围')
  await expect(scope).toBeFocused()
  await expect(scope.locator('option[value="unsplit"]')).toHaveCount(0)
  const rows = dialog.locator('.wl-work')
  await expect(rows).toHaveCount(12)
  await button('下一页').focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(dialog.locator('.wl-notice')).toBeFocused()
  await expect(rows.last()).toContainText('账单下载记录')
  await scan(page)
  await fit(page)
  await page.screenshot({ path: info.outputPath('wl-tasks.png') })
  await click('返回')
  await expect(dialog.locator(developer)).toBeFocused()
  await expect(people).toHaveValue('over')
  await click('看任务')
  await scope.selectOption('unsplit')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText(plain.id)
  await scope.selectOption('waiting')
  await dialog.getByLabel('搜索任务或需求').fill('账单下载记录')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('等待 T-1')
  await rows.first().focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(taskPath(large, 14))
  const selected = page.getByRole('region', { name: '当前任务 T-14' })
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport()
  await page.reload()
  await expect(selected).toBeFocused()
  await expect(selected).toContainText('账单下载记录')
  await page.screenshot({ path: info.outputPath('wl-task-link.png') })
  await page.goto(taskPath(large, 99))
  await expect(page.getByText('当前任务列表中已找不到 T-99，请核对最新分工。')).toBeVisible()
  await page.goto(taskPath(large, 99) + '/wrong')
  await expect(page.getByText(/当前任务列表中已找不到/)).toHaveCount(0)
  await page.goBack()
  await expect(page.getByText(/当前任务列表中已找不到/)).toBeVisible()
  expect(errors).toEqual([])
})
test('a developer starts work with an advisory zero and sees no duplicate startable tasks in either view', async ({
  page,
}, info) => {
  const errors = observe(page)
  const task = await build(page, '分店订单下载')
  const plan = await makePlan(page, '下载体验', [task])
  await command(page, {
    type: 'iteration.capacity',
    ...plan,
    stamp: (await read(page, plan)).workload?.stamp,
    owner: 'staff_dev',
    limit: 0,
    reason: '本期轮值',
  })
  const { click, dialog, submit } = desk(page)
  await login(page, 'DEV', plan.id)
  await expect(page.locator(summary)).toContainText('1 人超出上限')
  await click('查看分工')
  await expect(dialog.locator(developer)).toContainText('可开始 1')
  await expect(dialog.locator('.wl-edit')).toHaveCount(0)
  await dialog.locator(developer).click()
  await dialog.getByLabel('选择任务范围').selectOption('ready')
  await expect(dialog.locator('.wl-work')).toHaveCount(1)
  await dialog.locator('.wl-work').first().click()
  await expect(page).toHaveURL(taskPath(task, 1))
  const selected = page.getByRole('region', { name: '当前任务 T-1' })
  await expect(selected).toBeFocused()
  await selected.getByRole('button', { name: '开始', exact: true }).click()
  await submit('开始任务')
  await expect(selected).toContainText('进行中')
  await click('我负责')
  const mine = page.locator('.queue .item').filter({ hasText: task.id }).locator('.mine-note')
  await expect(mine).toHaveText('任务 2 项 · 就绪 0 项 · 进行中 1 项')
  await page.screenshot({ path: info.outputPath('wl-mine.png') })
  await page.goto(route(plan.id))
  const strip = page.locator(summary)
  await expect(strip).toContainText('可开始 0')
  await expect(strip).toContainText('进行中 1')
  await click('查看分工')
  await expect(dialog.locator(developer)).toContainText('等前置 1')
  await expect(dialog.locator(developer)).toContainText('进行中 1')
  await expect(dialog.locator(developer)).toContainText('未完 2 / 0')
  await expect(dialog.locator(developer)).toContainText('超出 2 项')
  await click('看任务')
  await dialog.getByLabel('选择任务范围').selectOption('ready')
  await expect(dialog).toContainText('当前范围暂无记录。')
  await dialog.getByLabel('选择任务范围').selectOption('doing')
  await expect(dialog.locator('.wl-work')).toHaveCount(1)
  expect(errors).toEqual([])
})
test('a dark phone can review stale work, set and clear an advisory limit and inspect a frozen closure', async ({
  page,
}, info) => {
  const errors = observe(page)
  const item = await build(page, '对账导出与隐私校验')
  const plan = await makePlan(page, '季度账单 · 第 7 期', [item])
  const { button, click, submit, choose, fill, dialog } = desk(page)
  await login(page, 'PRODUCT', plan.id)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 720 })
  const strip = page.locator(summary)
  const input = dialog.getByLabel(label)
  const reason = dialog.getByLabel('调整原因')
  await fit(page)
  await scan(page, summary)
  await click('查看分工')
  await click(editor)
  await input.fill('1')
  await reason.fill('轮值安排')
  const move = { type: 'task.move', ...item, taskId: 'T-1', status: 'doing' }
  await page.route(
    api + 'commands',
    async (interception) => {
      await command(page, move)
      await interception.continue()
    },
    { times: 1 },
  )
  await click('保存上限')
  await expect(dialog.getByRole('alert')).toContainText('分工已变化')
  await expect(button('保存上限')).toBeDisabled()
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-stale.png') })
  await click('重新核对')
  await expect(dialog).toBeHidden()
  await expect(strip).toContainText('进行中 1')
  await expect(strip).not.toContainText('超出上限')
  await click('查看分工')
  await click(editor)
  await input.fill('0')
  await reason.fill('下半周负责值班')
  await expect(dialog).toContainText('按当前分工将超出 2 项')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-limit-dark.png') })
  await submit('保存上限')
  await expect(strip).toContainText('1 人超出上限')
  await click('查看分工')
  await expect(dialog.locator(developer)).toContainText('超出 2 项')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-people-dark.png') })
  await click(adjust)
  await dialog.getByLabel('清除上限').check()
  await expect(input).toBeDisabled()
  await expect(button('确认清除')).toBeDisabled()
  await reason.fill('轮值结束')
  await submit('确认清除')
  await expect(strip).not.toContainText('超出上限')
  await click('查看分工')
  await expect(dialog.locator(developer)).toContainText('未设上限')
  await click('看任务')
  await expect(dialog.locator('.wl-work')).toHaveCount(2)
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-tasks-dark.png') })
  await click('完成')
  await click('结项')
  await expect(dialog.locator('.wl-close')).toContainText('进行中 1')
  await expect(page.locator('.toast')).toBeHidden()
  await expect(dialog.locator('.wl-close')).toContainText('转入其他迭代后按目标迭代的上限核对')
  await choose('destination', 'backlog')
  await fill('reason', '本期复核完毕')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-closing-dark.png') })
  await submit('确认结项')
  await expect(strip).toContainText('结项时的分工')
  await command(page, {
    ...move,
    version: item.version + 1,
    status: 'done',
    evidence: '合并申请 52',
  })
  await page.reload()
  await expect(strip).toContainText('进行中 1')
  await fit(page)
  await scan(page, summary)
  await page.screenshot({ path: info.outputPath('wl-closed-dark.png') })
  await click('查看分工')
  await expect(dialog).toContainText('结项时的分工，点击任务查看当前详情')
  await expect(dialog.locator(developer)).toContainText('未完 2')
  await expect(dialog.locator('.wl-edit')).toHaveCount(0)
  await dialog.locator(developer).click()
  await expect(dialog.locator('.wl-work').first()).toContainText('进行中')
  await dialog.locator('.wl-work').first().click()
  await expect(page).toHaveURL(taskPath(item, 1))
  const selected = page.getByRole('region', { name: '当前任务 T-1' })
  await expect(selected).toBeFocused()
  await expect(selected).toContainText('已完成')
  await expect(selected).toContainText('合并申请 52')
  expect(errors).toEqual([])
})
test('a viewer can retry, open work awaiting approval and revisit a removed historical task without write controls', async ({
  page,
}, info) => {
  const errors = observe(page)
  const draft = await build(page, '账单字段权限划分', planTasks, true)
  const unsplit = await create(page, '对账结果订阅确认')
  const plan = await makePlan(page, '权限调整与复核', [draft, unsplit])
  const { click, button, dialog } = desk(page)
  await login(page, 'VIEWER', plan.id)
  for (const name of ['结项', '排入需求', '调整迭代']) await expect(button(name)).toHaveCount(0)
  let requests = 0
  await page.route(api + 'iterations/' + plan.id + '/workload**', async (req) => {
    requests++
    if (requests === 1) return req.fulfill({ status: 503, json: { message: '请稍后读取团队分工' } })
    return req.continue()
  })
  await expect(page.locator(summary)).toContainText('未拆需求 1')
  expect(requests).toBe(0)
  await click('查看分工')
  await expect(dialog.getByRole('alert')).toContainText('请稍后读取团队分工')
  await click('重试')
  await expect(dialog.locator(developer)).toContainText('待开发 2')
  await expect(dialog.locator('.wl-edit')).toHaveCount(0)
  expect(requests).toBe(2)
  await dialog.getByLabel('选择成员范围').selectOption('all')
  await expect(dialog.locator('.wl-member')).toHaveCount(2)
  await expect(dialog.locator('.wl-edit')).toHaveCount(0)
  await scan(page)
  await page.screenshot({ path: info.outputPath('wl-viewer.png') })
  await click('看任务')
  await dialog.getByLabel('选择任务范围').selectOption('unsplit')
  await expect(dialog.locator('.wl-work')).toHaveCount(1)
  await dialog.locator('.wl-work').first().click()
  await expect(page).toHaveURL(root + 'work/' + unsplit.id + '/overview')
  await expect(page.locator('.crumb code')).toHaveText(unsplit.id)
  const original = await read(page, plan)
  await command(page, {
    type: 'iteration.close',
    ...plan,
    snapshot: original.snapshot,
    destination: 'backlog',
    reason: '评审材料待补充',
  })
  await command(page, { type: 'task.remove', ...draft, taskId: 'T-2' })
  await page.goto(route(plan.id))
  await page.reload()
  await expect(page.locator(summary)).toContainText('结项时的分工')
  await click('查看分工')
  await dialog.getByLabel('选择成员范围').selectOption('all')
  await expect(dialog.locator('.wl-member')).toHaveCount(1)
  await expect(dialog.locator(developer)).toContainText('待开发 2')
  await expect(dialog.locator('.wl-edit')).toHaveCount(0)
  await click('看任务')
  await dialog.getByLabel('选择任务范围').selectOption('planned')
  await expect(dialog.locator('.wl-work')).toHaveCount(2)
  await dialog.locator('.wl-work').last().click()
  await expect(page).toHaveURL(taskPath(draft, 2))
  await expect(page.getByText('当前任务列表中已找不到 T-2，请核对最新分工。')).toBeVisible()
  await expect(page.locator('.task-detail')).toHaveCount(1)
  await expect(page.locator('.task-detail')).toContainText('T-1')
  await expect(page.locator('.task-detail')).not.toBeFocused()
  await page.screenshot({ path: info.outputPath('wl-removed.png') })
  expect(errors).toEqual([])
})
test('the existing demo illustrates three distinct states and an unsplit requirement with no seeded overrides', async ({
  page,
}, info) => {
  const { click, dialog } = desk(page)
  await page.goto(freshUrl + '/#/VO/work/VO-128/overview')
  await page.locator('.iteration-link').click()
  const strip = page.locator(summary)
  for (const text of ['未完成任务 3', '可开始 1', '进行中 1', '未拆需求 1'])
    await expect(strip).toContainText(text)
  await click('查看分工')
  await expect(dialog.locator('.wl-member')).toHaveCount(3)
  for (const text of ['可开始 1', '进行中 1', '等前置 1']) await expect(dialog).toContainText(text)
  await expect(dialog.getByText('未设上限')).toHaveCount(3)
  await page.screenshot({ path: info.outputPath('wl-demo.png') })
  await dialog.locator('[data-member="view/member2"]').click()
  await expect(dialog.locator('.wl-work')).toHaveCount(1)
  await dialog.locator('.wl-work').click()
  await expect(page).toHaveURL(freshUrl + '/#/VO/work/VO-128/tasks/T-3')
  await expect(page.getByRole('region', { name: '当前任务 T-3' })).toBeFocused()
})
