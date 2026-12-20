import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, planTasks, testKey } from '../tests/fixtures.ts'
import type { Detail } from '../packages/contracts/views.ts'
import { maxDependencyLinks } from '../packages/contracts/dependencies.ts'
import { maxIterationScope } from '../packages/contracts/iteration-limits.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const api = privateUrl + '/api/projects/DEPEND/'
const root = privateUrl + '/#/DEPEND/'
const route = (id: string, tab = 'overview') => root + 'work/' + id + '/' + tab
const key = (role: string) => testKey('USER_DEPEND_' + role)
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
    value: { ...sampleBrief, title, owner: 'depend_product' },
  })
}
async function build(page: Page, title: string) {
  let ref = await create(page, title)
  const act = async (type: string, data: object = {}) => {
    ref = await command(page, { type, ...ref, ...data })
  }
  const approve = () => act('review.decide', { outcome: 'approve', reason: '方案可用' })
  await act('requirement.confirm')
  await act('design.save', { value: sampleDesign })
  await act('task.import', { items: planTasks, owner: 'depend_admin' })
  await act('review.submit')
  await approve()
  for (const taskId of ['T-1', 'T-2'])
    await act('task.move', { taskId, status: 'done', evidence: 'PR 541' })
  await act('review.submit', { evidence: 'PR 541' })
  await approve()
  await act('review.check', { criterion: 0, verdict: 'passed', evidence: '测试凭证 206' })
  await act('review.check', { criterion: 1, verdict: 'passed', evidence: '测试凭证 207' })
  await approve()
  return ref
}
async function fit(page: Page) {
  const overflows = await page
    .locator(
      'main,.queue-head,.rw-filter,.rw-filter .filters,.dialog,.form-fields,.rw-notice,.rw-effect,.meta,.crumb,.actions,.dp-panel,.dp-head,.dp-tabs,.dp-row,.dp-counts,.dp-decision,.dp-warning,.dp-ident,.dp-item,.dp-side,.dp-pagination,.it-open,.it-alerts',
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

async function read(page: Page, item: Ref): Promise<Detail> {
  const res = await page.request.get(api + 'requirements/' + item.id, {
    headers: { Authorization: 'Bearer ' + key('ADMIN') },
  })
  expect(res.status(), await res.text()).toBe(200)
  return res.json()
}
async function link(page: Page, downstream: Ref, upstream: Ref, relation?: Ref) {
  const { revision } = (await read(page, downstream)).dependencies
  return command(page, {
    type: relation ? 'requirement.dependencyRemove' : 'requirement.dependencyAdd',
    ...downstream,
    upstream,
    revision,
    relation,
    reason: relation ? '沿用旧版接口' : '等待权限接口联调',
  })
}

test('a product member chooses prerequisites by keyboard, retries one committed request and visits both directions', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const down = await create(page, '按门店导出退款明细')
  const up = await create(page, '按角色验证导出权限')
  const later = await create(page, '对账服务读取退款明细')
  await link(page, later, down)
  for (let n = 0; n < 13; n++) await create(page, '候选验证 ' + n)
  await login(page, 'PRODUCT', down.id)
  const panel = page.locator('.dp-panel')
  await expect(panel).toContainText('阻塞下游 1')
  await scan(page, '.rw-filter')
  await button('添加前置').focus()
  await page.keyboard.press('Enter')
  const search = dialog.getByLabel('搜索前置需求')
  const choices = dialog.locator('.dp-choice')
  await expect(search).toBeFocused()
  await expect(choices).toHaveCount(12)
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('dep-candidates.png') })
  await dialog.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(choices).toHaveCount(2)
  await search.fill('对账服务')
  await expect(dialog).toContainText('没有匹配')
  await search.fill(up.id.toLowerCase())
  await expect(choices).toHaveCount(1)
  await choices.first().focus()
  await page.keyboard.press('Enter')
  const reason = dialog.getByLabel('添加原因')
  await expect(reason).toBeFocused()
  await expect(dialog).toContainText('下游需求 · ' + down.id + ' · v1')
  await expect(dialog).toContainText('等待前置 · ' + up.id + ' · v1')
  await reason.fill('   ')
  await expect(button('确认添加')).toBeDisabled()
  await reason.fill('导出文件必须按门店角色控制')
  await reason.press('Enter')
  await expect(dialog).toBeVisible()
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('dep-confirm.png') })
  const writes: object[] = []
  await page.route(api + 'commands', async (interception) => {
    const request = interception.request()
    if (request.postDataJSON().type !== 'requirement.dependencyAdd') return interception.continue()
    writes.push({ key: request.headers()['idempotency-key'], payload: request.postDataJSON() })
    if (writes.length > 1) return interception.continue()
    expect((await interception.fetch()).status()).toBe(200)
    await interception.abort('failed')
  })
  await click('确认添加')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(reason).toBeDisabled()
  await click('原样重试')
  await expect(dialog).toBeHidden()
  expect(writes).toHaveLength(2)
  expect(writes[0]).toEqual(writes[1])
  await expect(panel).toContainText('等待前置 1')
  await expect(panel).toContainText('阻塞下游 1')
  const detail = await read(page, down)
  expect(detail.dependencies.waiting).toHaveLength(1)
  expect(detail.events.filter((e) => e.type === 'requirement.dependencyAdd')).toHaveLength(2)
  await click('依赖')
  const row = page.locator('.queue .item').filter({ hasText: '按门店导出退款明细' })
  await expect(row).toContainText('等待前置 1')
  await expect(row).toContainText('阻塞下游 1')
  await row.click()
  await scan(page, '.dp-panel')
  await scan(page, '.dp-counts')
  await fit(page)
  await page.screenshot({ path: info.outputPath('dep-overview.png') })
  await click('查看依赖')
  await expect(dialog).toContainText('导出文件必须按门店角色控制')
  await expect(dialog).toContainText('叶经理 添加')
  await click('阻塞下游 1')
  await expect(dialog).toContainText('请前往对应下游需求')
  await expect(button('解除前置 ' + later.id)).toHaveCount(0)
  await dialog.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(later.id))
  await expect(page.locator('main h1')).toHaveText('对账服务读取退款明细')
  await panel.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(down.id))
  await panel.locator('.dp-item').filter({ hasText: up.id }).click()
  await expect(page).toHaveURL(route(up.id))
  await expect(panel).toContainText('阻塞下游 1')
  expect(errors).toEqual([])
})

test('live graph changes reject stale confirmations and prevent indirect cycles even when endpoint work has not changed', async ({
  page,
}) => {
  const { button, click, dialog } = desk(page)
  const down = await create(page, '合同发布')
  const other = await create(page, '合同注册')
  const candidate = await create(page, '合同归档')
  const waiting = await create(page, '合同备份')
  await link(page, waiting, down)
  await login(page, 'PRODUCT', down.id)
  await page.route(
    '**/dependencies?view=candidates*',
    (route) => route.fulfill({ status: 503, json: { message: '暂时无法查找' } }),
    { times: 1 },
  )
  await click('添加前置')
  await expect(dialog.getByRole('alert')).toContainText('暂时无法查找')
  await dialog.getByRole('button', { name: '重试' }).click()
  const search = dialog.getByLabel('搜索前置需求')
  await expect(dialog.locator('.dp-choice').first()).toBeVisible()
  async function choose() {
    await search.fill('合同归档')
    await dialog.locator('.dp-choice').filter({ hasText: '合同归档' }).click()
    await dialog.getByLabel('添加原因').fill('归档后才能发布')
  }
  await choose()
  await link(page, candidate, waiting)
  await click('确认添加')
  await expect(dialog.getByRole('alert')).toContainText('循环依赖')
  await expect(button('确认添加')).toBeDisabled()
  await click('重新核对')
  await click('添加前置')
  await search.fill('合同归档')
  await expect(dialog).toContainText('没有匹配')
  await search.fill('合同注册')
  await dialog.locator('.dp-choice').filter({ hasText: '合同注册' }).click()
  await dialog.getByLabel('添加原因').fill('登记')
  await link(page, down, other)
  await click('确认添加')
  await expect(dialog.getByRole('alert')).toContainText('依赖已更新')
  await click('重新核对')
  await expect(page.locator('.dp-panel')).toContainText('等待前置 1')
  expect((await read(page, down)).dependencies.waiting).toHaveLength(1)
})

test('a withdrawn prerequisite remains visible until restored and explicitly removed from the downstream on a dark phone', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const down = await create(page, '分公司月度订单导出')
  const up = await create(page, '销售部门访问控制')
  await link(page, down, up)
  await login(page, 'PRODUCT', up.id)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 690 })
  await click('撤回需求')
  await expect(dialog).toContainText('撤回后仍会阻塞 1 条下游需求。')
  await dialog.getByLabel('撤回原因').fill('重新核对人员范围')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('dep-withdraw.png') })
  await click('确认撤回')
  await expect(page.locator('.rw-notice')).toContainText('重新核对人员范围')
  await expect(button('添加前置')).toHaveCount(0)
  const panel = page.locator('.dp-panel')
  await panel.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(down.id))
  await expect(panel).toContainText('已撤回')
  await expect(page.locator('.toast')).toHaveCount(0)
  await panel.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await fit(page)
  await scan(page, '.dp-panel')
  await page.screenshot({ path: info.outputPath('dep-dark-overview.png') })
  await click('查看依赖')
  await expect(dialog).toContainText('前置已撤回，仍需等待交付或解除依赖')
  await scan(page)
  await fit(page)
  await page.screenshot({ path: info.outputPath('dep-dark-warning.png') })
  await dialog.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(up.id))
  await click('恢复需求')
  await dialog.getByLabel('恢复原因').fill('店内销售可查看')
  await click('确认恢复')
  await expect(page.locator('.rw-notice')).toHaveCount(0)
  await expect(panel).toContainText('阻塞下游 1')
  await panel.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(down.id))
  await expect(panel).toContainText('等待前置 1')
  await expect(panel).not.toContainText('已撤回')
  await click('查看依赖')
  await click('解除前置 ' + up.id)
  await expect(dialog).toContainText('等待权限接口联调')
  await expect(button('确认解除')).toBeDisabled()
  await dialog.getByLabel('解除原因').fill('由本地权限接口完成')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('dep-dark-remove.png') })
  await click('确认解除')
  await expect(panel).toContainText('保留 1 条历史记录')
  await click('查看依赖')
  await expect(dialog).toContainText('已解除')
  await expect(dialog).toContainText('由本地权限接口完成')
  await scan(page)
  await fit(page)
  await page.screenshot({ path: info.outputPath('dep-dark-history.png') })
  await page.keyboard.press('Escape')
  await expect(button('查看依赖')).toBeFocused()
  await click('返回列表')
  await click('依赖')
  await page.getByLabel('搜索标题或编号').fill('分公司月度订单')
  await expect(page.locator('.queue')).toContainText('没有匹配的需求')
  await scan(page, '.rw-filter')
  await fit(page)
  await page.screenshot({ path: info.outputPath('dep-dark-queue.png') })
})

test('a full iteration and a full dependency list retain navigation with role-specific controls', async ({
  page,
  browser,
}, info) => {
  const { button, click, dialog } = desk(page)
  const down = await create(page, '导出与计费校验')
  const items = [down]
  for (let index = 1; index < maxIterationScope; index++) {
    const other = await create(page, '容量校验 ' + index)
    items.push(other)
    if (index <= maxDependencyLinks) await link(page, down, other)
  }
  const plan = await command(page, {
    type: 'iteration.create',
    value: { name: '容量核验迭代', goal: '分批上线', start: '2098-02-01', end: '2098-02-28' },
  })
  await command(page, { type: 'iteration.add', ...plan, items })
  await login(page, 'ADMIN', down.id)
  await expect(button('添加前置')).toHaveCount(0)
  const panel = page.locator('.dp-panel')
  await expect(panel).toContainText('已达 16 条前置')
  await click('查看依赖')
  await expect(button('等待前置 16')).toBeVisible()
  await expect(dialog.locator('.dp-row')).toHaveCount(maxDependencyLinks)
  await expect(button('解除前置 ' + items[1]!.id)).toHaveCount(1)
  await click('完成')
  await page.locator('.iteration-link').click()
  await expect(button('排入需求')).toBeDisabled()
  await expect(page.locator('.it-board')).toContainText('本期已达 100 项上限')
  await click('有阻塞 1')
  await expect(page.locator('.it-item')).toHaveCount(1)
  await expect(page.locator('.it-item')).toContainText('等 16 项')
  await fit(page)
  await scan(page, '.it-alerts')
  await page.screenshot({ path: info.outputPath('dep-iteration.png') })
  const viewer = await browser.newPage({ viewport: { width: 320, height: 700 }, locale: 'zh-CN' })
  try {
    const ui = desk(viewer)
    await login(viewer, 'VIEWER', down.id)
    await expect(ui.button('添加前置')).toHaveCount(0)
    await ui.click('查看依赖')
    await expect(ui.dialog.locator('.dp-row')).toHaveCount(maxDependencyLinks)
    await expect(ui.dialog.getByText('解除前置', { exact: true })).toHaveCount(0)
    await expect(ui.dialog.locator('input,button[type=submit]')).toHaveCount(0)
    await fit(viewer)
    await ui.click('完成')
    await viewer.locator('.iteration-link').click()
    await ui.click('有阻塞 1')
    await expect(viewer.locator('.it-item')).toHaveCount(1)
    for (const label of ['排入需求', '结项', '调整迭代'])
      await expect(ui.button(label)).toHaveCount(0)
    await expect(viewer.locator('.it-item button')).toHaveCount(1)
    await fit(viewer)
    await viewer.screenshot({ path: info.outputPath('dep-viewer.png') })
    await viewer.locator('.it-open').click()
    await expect(viewer).toHaveURL(route(down.id))
    await expect(viewer.locator('.dp-panel')).toContainText('等待前置 16')
    await expect(ui.button('添加前置')).toHaveCount(0)
  } finally {
    await viewer.close()
  }
})

test('operators see the gate while an approved prerequisite dispatches, then the next plan opens after verification', async ({
  page,
  browser,
}, info) => {
  const { button, click, dialog, fill, submit, approve, choose } = desk(page)
  const down = await build(page, '月度账单导出')
  const up = await build(page, '统一授权服务')
  await link(page, down, up)
  await login(page, 'ADMIN', down.id)
  await click('发布与运维')
  await expect(button('退回开发')).toBeEnabled()
  await expect(button('创建发布计划')).toBeDisabled()
  await expect(page.locator('.dp-warning')).toContainText('等待 1 条前置需求交付后')
  await fit(page)
  await scan(page, '.dp-warning')
  await page.screenshot({ path: info.outputPath('dep-release.png') })
  await click('查看前置')
  await expect(button('解除前置 ' + up.id)).toBeVisible()
  await dialog.locator('.dp-item').first().click()
  await expect(page).toHaveURL(route(up.id))
  await click('发布与运维')
  await click('创建发布计划')
  await fill('artifact', 'authorization:2.0')
  await fill('fallback', 'authorization:1.9')
  await fill('strategy', '验签正常后交付')
  await submit('提交审批')
  await approve('审批发布', '核对预发布配置')
  await click('概览')
  await expect(page.locator('.dp-panel')).toContainText('阻塞下游 1')
  await expect(button('添加前置')).toHaveCount(0)
  await click('发布与运维')
  await expect(button('下发部署')).toBeEnabled()
  await click('下发部署')
  await submit('确认下发部署')
  await click('记录回执')
  await choose('result', 'success')
  await fill('evidence', '预发已部署')
  await submit()
  const operator = await browser.newPage({ viewport: { width: 320, height: 720 }, locale: 'zh-CN' })
  try {
    const ui = desk(operator)
    await login(operator, 'OPERATOR', down.id)
    await ui.click('发布与运维')
    await expect(ui.button('创建发布计划')).toBeDisabled()
    await expect(ui.button('退回开发')).toHaveCount(0)
    await ui.click('查看前置')
    await expect(ui.dialog).toContainText('观察')
    await expect(ui.button('解除前置 ' + up.id)).toHaveCount(0)
    await fit(operator)
    await ui.click('完成')
    await click('立即检查')
    await expect(button('确认交付')).toBeEnabled()
    await click('确认交付')
    await fill('evidence', '服务指标健康')
    await submit()
    await expect(page.locator('.meta .status')).toHaveText('已交付')
    await click('概览')
    await expect(page.locator('.dp-panel')).toContainText('保留 1 条历史记录')
    await expect(button('添加前置')).toHaveCount(0)
    await operator.reload()
    await expect(ui.button('创建发布计划')).toBeEnabled()
    await expect(ui.button('查看前置')).toHaveCount(0)
    await ui.click('概览')
    await ui.click('查看依赖')
    await expect(ui.dialog).toContainText('已满足')
    await expect(ui.dialog).toContainText('统一授权服务')
    await fit(operator)
    await operator.screenshot({ path: info.outputPath('dep-fulfilled.png') })
  } finally {
    await operator.close()
  }
})

test('open decisions detect live peer changes and archived links remain pageable and keyboard accessible', async ({
  page,
}) => {
  const { button, click, dialog } = desk(page)
  const down = await create(page, '渠道明细脱敏')
  const up = await create(page, '重整授权策略')
  for (let index = 0; index < 13; index++) {
    const edge = await link(page, down, up)
    await link(page, down, up, edge)
  }
  await link(page, down, up)
  await login(page, 'PRODUCT', down.id)
  await click('查看依赖')
  await click('历史 13')
  await expect(dialog.locator('.dp-row')).toHaveCount(12)
  await fit(page)
  await dialog.getByRole('button', { name: '下一页', exact: true }).click()
  await expect(dialog.locator('.dp-row')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: '下一页', exact: true })).toBeDisabled()
  await expect(dialog).toContainText('沿用旧版接口')
  await click('等待前置 1')
  await click('解除前置 ' + up.id)
  await dialog.getByLabel('解除原因').fill('改用新的授权方式')
  await command(page, { type: 'requirement.withdraw', ...up, iteration: null, reason: '重新评估' })
  await expect(dialog.getByRole('alert')).toContainText('工作台信息已过期', { timeout: 12000 })
  await expect(button('确认解除')).toBeDisabled()
  await expect(dialog.getByLabel('解除原因')).toBeDisabled()
  await fit(page)
  await click('重新核对')
  await expect(page.locator('.dp-panel')).toContainText('已撤回')
  expect((await read(page, down)).dependencies.waiting).toHaveLength(1)
  for (const width of [1100, 800, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 690 })
    await fit(page)
  }
})
