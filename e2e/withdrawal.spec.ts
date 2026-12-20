import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { createHmac, randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, planTasks, testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const api = privateUrl + '/api/projects/WITHDRAW/'
const root = privateUrl + '/#/WITHDRAW/'
const route = (id: string, tab = 'overview') => root + 'work/' + id + '/' + tab
const key = (role: string) => testKey('USER_WITHDRAW_' + role)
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
function create(page: Page, title: string, items: string[] = []) {
  return command(page, {
    type: 'requirement.create',
    items,
    value: { ...sampleBrief, title, owner: 'withdraw_product' },
  })
}
async function build(page: Page, title: string, stage: 'development' | 'acceptance' | 'release') {
  let ref = await create(page, title)
  const act = async (type: string, data: object = {}) => {
    ref = await command(page, { type, ...ref, ...data })
  }
  const approve = () => act('review.decide', { outcome: 'approve', reason: '方案可用' })
  await act('requirement.confirm')
  await act('design.save', { value: sampleDesign })
  await act('task.import', { items: planTasks, owner: 'withdraw_admin' })
  await act('review.submit')
  await approve()
  if (stage === 'development') return ref
  for (const taskId of ['T-1', 'T-2'])
    await act('task.move', { taskId, status: 'done', evidence: 'PR 541' })
  await act('review.submit', { evidence: 'PR 541' })
  await approve()
  await act('review.check', { criterion: 0, verdict: 'passed', evidence: '测试凭证 206' })
  if (stage === 'acceptance') return ref
  await act('review.check', { criterion: 1, verdict: 'passed', evidence: '测试凭证 207' })
  await approve()
  return ref
}
async function fit(page: Page) {
  const overflows = await page
    .locator(
      'main,.queue-head,.rw-filter,.rw-filter .filters,.dialog,.form-fields,.rw-notice,.rw-heading,.rw-actor,.rw-tools,.rw-effect,.rw-form .actions,.meta,.crumb',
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

test('an iteration race requires rechecking and a lost response replays the same removal', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const item = await build(page, '门店结算核对', 'development')
  const value = { name: '财务核对', goal: '导出账单', start: '2098-11-02', end: '2098-11-15' }
  const plan = await command(page, { type: 'iteration.create', value })
  const selected = await command(page, { type: 'iteration.add', ...plan, items: [item] })
  await login(page, 'PRODUCT', item.id)
  const notice = page.locator('.rw-notice')
  await expect(page.locator('.iteration-link')).toContainText(value.name)
  await click('关注')
  await expect(button('取消关注')).toBeVisible()
  await scan(page, '.rw-filter')
  await button('撤回需求').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('撤回验证 · WITHDRAW · ' + item.id + ' · v' + item.version)
  await expect(dialog).toContainText('2 项未完成任务')
  await expect(dialog).toContainText('从「财务核对」移出')
  await expect(dialog).toContainText('不发送业务反馈')
  await expect(button('确认撤回')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(button('撤回需求')).toBeFocused()
  await click('撤回需求')
  const reason = dialog.getByLabel('撤回原因')
  await reason.fill('  ')
  await expect(button('确认撤回')).toBeDisabled()
  await reason.fill('业务范围需要复核')
  await reason.press('Enter')
  await expect(dialog).toBeVisible()
  await scan(page)
  await fit(page)
  await page.screenshot({ path: info.outputPath('withdraw-confirm.png') })
  const changed = await command(page, {
    type: 'iteration.update',
    ...selected,
    value: { ...value, name: '结算核对二期' },
  })
  await click('确认撤回')
  await expect(dialog.getByRole('alert')).toContainText('迭代范围已变化')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(reason).toBeDisabled()
  await expect(button('确认撤回')).toBeDisabled()
  await click('重新核对')
  await expect(page.locator('.iteration-link')).toContainText('结算核对二期')
  await click('我负责')
  await page.locator('.queue .item').filter({ hasText: item.id }).click()
  await click('撤回需求')
  await expect(dialog).toContainText('从「结算核对二期」移出')
  await reason.fill('优先完成退款服务')
  const writes: string[] = []
  await page.route(api + 'commands', async (route) => {
    const req = route.request()
    if (req.postDataJSON()?.type !== 'requirement.withdraw') return route.continue()
    expect(req.postDataJSON().iteration).toEqual(changed)
    writes.push(req.headers()['idempotency-key']!)
    if (writes.length > 1) return route.continue()
    expect((await route.fetch()).status()).toBe(200)
    await route.abort('failed')
  })
  await click('确认撤回')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await expect(reason).toBeDisabled()
  await click('原样重试')
  await expect(notice).toContainText('优先完成退款服务')
  await expect(page.locator('main h1')).toBeFocused()
  await expect(notice).toContainText('景经理')
  await expect(notice).toContainText('撤回前 · 开发中')
  await expect(button('已撤回')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.queue .chosen .rw-status')).toHaveText('已撤回')
  expect(writes).toHaveLength(2)
  expect(writes[0]).toBe(writes[1])
  for (const control of ['交接', '新建跟进', '撤回需求', '查看任务'])
    await expect(button(control)).toHaveCount(0)
  await scan(page, '.rw-notice')
  await fit(page)
  await page.screenshot({ path: info.outputPath('withdraw-history.png') })
  await click('原迭代 · 结算核对二期')
  await expect(page).toHaveURL(root + 'iterations/' + plan.id)
  await expect(page.locator('.it-empty')).toContainText('尚未排入')
  await page.goto(route(item.id))
  await expect(button('已撤回')).toHaveAttribute('aria-pressed', 'true')
  const search = page.getByLabel('搜索标题或编号')
  await search.fill('无匹配范围')
  await expect(page.locator('.queue')).toContainText('没有匹配的需求')
  for (const q of [item.id.toLowerCase(), '门店结算']) {
    await search.fill(q)
    await expect(page.locator('.queue .item')).toHaveCount(1)
    await expect(page.locator('.queue .item')).toContainText(item.id)
  }
  await click('进行中')
  await expect(page.locator('.queue .item')).toHaveCount(0)
  for (const scope of ['已关注', '全部', '已撤回']) {
    await click(scope)
    await expect(page.locator('.queue .item .rw-status')).toHaveText('已撤回')
  }
  await page.locator('.queue .item').click()
  await click('恢复需求')
  await expect(dialog).toContainText('回到待排期')
  await expect(button('确认恢复')).toBeDisabled()
  await dialog.getByLabel('恢复原因').fill('退款范围已达成一致')
  await scan(page)
  await click('确认恢复')
  await expect(page.locator('main h1')).toBeFocused()
  await expect(notice).toHaveCount(0)
  await expect(button('进行中')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.iteration-link')).toHaveCount(0)
  await expect(page.locator('.meta')).toContainText('开发中')
  await expect(button('交接')).toBeVisible()
  await click('动态')
  await expect(page.locator('.timeline')).toContainText('优先完成退款服务')
  await expect(page.locator('.timeline')).toContainText('退款范围已达成一致')
  await expect(page.locator('.timeline').getByText('撤回需求', { exact: true })).toHaveCount(1)
  expect(errors).toEqual([])
})

test('a dark phone keeps verified issue history readable and all requirement tabs frozen', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const payload = JSON.stringify({
    action: 'opened',
    repository: { full_name: 'Review/Orders' },
    issue: {
      id: 704,
      number: 451,
      title: '月度发票导出',
      body: '对账格式由结算组确认',
      user: { login: 'workflow' },
    },
  })
  async function receive() {
    const reply = await page.request.post(privateUrl + '/api/hooks/WITHDRAW/github', {
      data: payload,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'issues',
        'x-hub-signature-256':
          'sha256=' +
          createHmac('sha256', testKey('WITHDRAW_INGRESS')).update(payload).digest('hex'),
      },
    })
    expect(reply.status(), await reply.text()).toBe(200)
    return reply.json()
  }
  const ticket = await receive()
  const item = await create(page, '月度发票导出', [ticket.id])
  await command(page, { type: 'requirement.ask', ...item, question: '汇总还是明细？' })
  await command(page, { type: 'comment.add', id: item.id, text: '保留原表结构' })
  await login(page, 'ADMIN', item.id)
  await click('业务反馈')
  await dialog.getByLabel('我已确认接收方和对外全文').check()
  await click('确认发送')
  await expect(dialog.locator('.feedback-receipt')).toContainText('774')
  await click('完成')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 714 })
  await click('撤回需求')
  await expect(dialog).toContainText('从在途工作和待办提醒中移出')
  const reason = '上游数据源迁移，本月按原始账单交付'
  await dialog.getByLabel('撤回原因').fill(reason)
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('withdraw-dark-phone.png') })
  await click('确认撤回')
  const notice = page.locator('.rw-notice')
  await expect(notice).toContainText(reason)
  const replay = await receive()
  expect(replay.id).toBe(ticket.id)
  expect(replay.duplicate).toBe(true)
  await page.reload()
  await expect(notice).toContainText('撤回前 · 需求确认')
  await fit(page)
  await scan(page, '.rw-notice')
  await page.screenshot({ path: info.outputPath('withdraw-dark-history.png') })
  for (const name of [
    '交接',
    '撤回需求',
    '编辑需求',
    '确认需求',
    '处理澄清',
    '发起澄清',
    '业务反馈',
  ])
    await expect(button(name)).toHaveCount(0)
  await expect(page.locator('main')).toContainText('汇总还是明细？')
  await click('回告记录')
  await expect(dialog).toContainText('需求已撤回，仅供查看历史回告')
  await expect(dialog.locator('.feedback-receipt')).toContainText('774')
  await expect(dialog.locator('button[type=submit],input,select,.feedback-preview')).toHaveCount(0)
  await expect(button('核对结果')).toHaveCount(0)
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('withdraw-receipt.png') })
  await page.keyboard.press('Escape')
  await expect(button('回告记录')).toBeFocused()
  await page.locator('.source').click()
  await expect(dialog).toContainText('对账格式由结算组确认')
  await page.keyboard.press('Escape')
  for (const [tab, absent] of [
    ['方案与评审', '修订'],
    ['任务', '新建任务'],
    ['AI 协作', '发起 AI 协作'],
    ['发布与运维', '上报事件'],
    ['动态', '添加评论'],
  ] as const) {
    await page.locator('.tabs button').filter({ hasText: tab }).click()
    await expect(page.locator('.tabs [aria-current=page]')).toContainText(tab)
    await expect(button(absent)).toHaveCount(0)
    await expect(notice).toContainText(reason)
    await fit(page)
  }
  await expect(page.locator('main')).toContainText('保留原表结构')
  await click('返回列表')
  await expect(button('已撤回')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.queue .item').filter({ hasText: item.id })).toContainText('已撤回')
  await fit(page)
  await scan(page, '.rw-filter')
  await page.screenshot({ path: info.outputPath('withdraw-dark-list.png') })
  await page.locator('.queue .item').filter({ hasText: item.id }).click()
  await click('恢复需求')
  await dialog.getByLabel('恢复原因').fill('新数据源已就绪')
  await scan(page)
  await fit(page)
  await click('确认恢复')
  await expect(button('处理澄清')).toBeVisible()
  await expect(page.locator('.source')).toContainText('1 条关联消息')
  await click('业务反馈')
  await expect(dialog.locator('.feedback-receipt')).toHaveCount(1)
  await expect(button('确认发送')).toHaveCount(0)
  await expect(dialog.locator('.feedback-preview')).not.toContainText('已完成交付')
})

test('a reviewer can inspect prior acceptance evidence without approving a withdrawn request', async ({
  page,
}) => {
  const { button, click } = desk(page)
  const ref = await build(page, '验收待核对', 'acceptance')
  await command(page, { type: 'requirement.withdraw', ...ref, iteration: null, reason: '暂停验收' })
  await login(page, 'REVIEWER', ref.id)
  await expect(page.locator('.rw-notice')).toContainText('撤回前 · 测试验收')
  await expect(page.locator('main')).toContainText('测试凭证 206')
  for (const name of ['恢复需求', '撤回需求', '复测标准 1', '记录标准 2', '记录验收'])
    await expect(button(name)).toHaveCount(0)
  await click('方案与评审')
  await expect(page.locator('main')).toContainText('方案可用')
  await click('动态')
  await expect(button('添加评论')).toHaveCount(0)
  await expect(page.locator('.timeline')).toContainText('暂停验收')
})

test('a viewer may follow a withdrawn direct link without seeing administrative controls', async ({
  page,
}) => {
  const { click, button } = desk(page)
  const ref = await create(page, '跨角色查询')
  await command(page, { type: 'requirement.withdraw', ...ref, iteration: null, reason: '重新核价' })
  await login(page, 'VIEWER', ref.id)
  await expect(page.locator('.rw-notice')).toContainText('重新核价')
  await expect(button('已撤回')).toHaveAttribute('aria-pressed', 'true')
  await click('关注')
  await expect(button('取消关注')).toBeVisible()
  for (const name of ['撤回需求', '恢复需求', '工作交接', '交接', '回告记录', '新建'])
    await expect(button(name)).toHaveCount(0)
  await fit(page)
  await scan(page, '.rw-notice')
})

test('release planning must first return to development and no task mutation remains afterwards', async ({
  page,
}, info) => {
  const { button, click, dialog, fill, submit } = desk(page)
  const item = await build(page, '发布计划核对', 'release')
  await login(page, 'ADMIN', item.id)
  await expect(button('撤回需求')).toBeDisabled()
  await expect(page.locator('.rw-tools')).toContainText('待发布需求须由评审人先退回开发')
  await fit(page)
  await scan(page, '.rw-tools')
  await click('查看发布')
  await click('退回开发')
  await fill('reason', '未发送，请重新核对范围')
  await submit('确认退回')
  await click('概览')
  await expect(button('撤回需求')).toBeEnabled()
  await click('撤回需求')
  await expect(dialog).toContainText('2 项未完成任务')
  await dialog.getByLabel('撤回原因').fill('计划待调整')
  await click('确认撤回')
  await expect(page.locator('.rw-notice')).toContainText('撤回前 · 开发中')
  await page.locator('.tabs button').filter({ hasText: '任务' }).click()
  await expect(page.locator('.task-detail')).toHaveCount(2)
  for (const control of ['开始', '重开', '改派 T-1', '编辑 T-1', '移除 T-1', '新建任务'])
    await expect(button(control)).toHaveCount(0)
  await expect(page.locator('.task-detail button')).toHaveCount(0)
  for (const width of [1100, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 750 })
    await fit(page)
  }
  await page.screenshot({ path: info.outputPath('withdraw-frozen-tasks.png') })
})

test('a retry after another member restored the request shows the current work and both events', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const item = await create(page, '高峰时段订单限流')
  await login(page, 'PRODUCT', item.id)
  const trigger = button('撤回需求')
  await trigger.press('Enter')
  await click('取消')
  await expect(trigger).toBeFocused()
  // A replay can leave the original trigger mounted. It must not regain focus on success.
  const focus = await trigger.evaluateHandle((button) => {
    const state = { returned: false }
    button.addEventListener('focus', () => (state.returned = true), { once: true })
    return state
  })
  await trigger.press('Enter')
  await dialog.getByLabel('撤回原因').fill('暂时降低优先级')
  let key: string | undefined
  await page.route(api + 'commands', async (route) => {
    const request = route.request()
    if (request.postDataJSON()?.type !== 'requirement.withdraw') return route.continue()
    if (key) {
      expect(request.headers()['idempotency-key']).toBe(key)
      return route.continue()
    }
    key = request.headers()['idempotency-key']
    const response = await route.fetch()
    expect(response.status()).toBe(200)
    const { id, version } = await response.json()
    await command(page, { type: 'requirement.restore', id, version, reason: '运营确认保留' })
    await route.abort('failed')
  })
  await click('确认撤回')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await click('原样重试')
  await expect(page.locator('main h1')).toBeFocused()
  await expect(button('进行中')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.queue .chosen')).toContainText(item.id)
  await expect(page.locator('.rw-notice')).toHaveCount(0)
  await expect(page.getByText('操作已记录，需求已有后续变更', { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('withdraw-replay.png') })
  expect(await focus.jsonValue()).toEqual({ returned: false })
  await focus.dispose()
  await click('动态')
  const timeline = page.locator('.timeline')
  await expect(timeline.getByText('撤回需求', { exact: true })).toHaveCount(1)
  await expect(timeline.getByText('恢复需求', { exact: true })).toHaveCount(1)
  await expect(timeline).toContainText('暂时降低优先级')
  await expect(timeline).toContainText('运营确认保留')
})
