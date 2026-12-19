import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import {
  sampleBrief,
  sampleDesign,
  sampleScreen,
  planTasks,
  checkpoint,
  testKey,
} from '../tests/fixtures.ts'
import { freshUrl, privateUrl } from './urls.ts'
import { desk } from './support.ts'
import type { IncidentSnapshot } from '../packages/contracts/incident-review.ts'

const api = privateUrl + '/api/projects/INC/'
const title = '分页导出并验证高峰时段负载'
const secret = '演练：内部诊断记录'
async function example(request: APIRequestContext) {
  const headers = { authorization: 'Bearer ' + testKey('USER_INC_ADMIN') }
  async function send(data: object) {
    const r = await request.post(api + 'commands', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      data,
    })
    expect(r.status(), await r.text()).toBe(200)
    return (await r.json()) as { id: string; version: number }
  }
  const req = await send({
    type: 'requirement.create',
    value: { ...sampleBrief, owner: 'inc_admin' },
    items: [],
  })
  const { id } = await send({
    type: 'incident.report',
    title: '退款明细导出延迟超过 30 秒',
    detail: secret,
    requirement: req.id,
    severity: 'critical',
  })
  async function read() {
    const response = await request.get(api + 'incidents/' + id + '/review', { headers })
    expect(response.status()).toBe(200)
    return (await response.json()) as IncidentSnapshot
  }
  async function write(data: object) {
    const { incident } = await read()
    return send({ ...data, id, version: incident.version })
  }
  async function develop() {
    let version = req.version
    const apply = async (data: object) => {
      version = (await send({ ...data, id: req.id, version })).version
    }
    await apply({ type: 'requirement.confirm' })
    await apply({ type: 'design.save', value: { ...sampleDesign, screens: [sampleScreen] } })
    await apply({
      type: 'design.verify',
      designRevision: 1,
      verdict: 'pass',
      notes: '演练流程',
      report: { checked: 8, navigated: true, retried: true, issues: [] },
    })
    await apply({ type: 'task.import', items: planTasks, owner: 'inc_dev' })
    await apply({ type: 'review.submit' })
    await apply({ type: 'review.decide', outcome: 'approve', reason: 'verified' })
  }
  return { id, read, write, req: req.id, develop }
}
async function enter(page: Page, id: string, role = 'OPS', path = 'incidents/' + id) {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/INC/' + path)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_INC_' + role))
  await click('登录')
  return page.locator('.record.incident').first()
}
async function fit(page: Page, scope = '.dialog') {
  const wide = await page
    .locator(
      '.case-toolbar,.case-toolbar .filters,.case-view,.case-stats,.case-grid,.case-action,.case-review,.dialog,.form-fields,.record.incident',
    )
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(wide).toEqual([])
  const { violations } = await new AxeBuilder({ page })
    .include(scope)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary])).toEqual([])
}
const fixed = { type: 'incident.resolve', resolution: '连续检查正常' }
const review = {
  type: 'incident.review',
  impact: '五家门店',
  causeStatus: 'confirmed',
  cause: secret,
  recovery: '检查正常',
  actions: [{ title, due: '2099-12-01', owner: 'inc_dev' }],
}
for (const width of [1440, 320]) {
  test(
    'respond, correct, follow up and verify recovery at ' + width + ' px',
    async ({ page, request }, info) => {
      await page.setViewportSize({ width, height: 825 })
      await page.emulateMedia({
        colorScheme: width === 320 ? 'dark' : 'light',
        reducedMotion: 'reduce',
      })
      const s = await example(request)
      const row = await enter(page, s.id)
      const { click, button, dialog, submit, choose, fill } = desk(page)
      await expect(row).toContainText(secret)
      await fit(page, '.case-toolbar')
      await click('认领')
      await submit()
      const trigger = button('处置与复盘')
      await trigger.focus()
      await page.keyboard.press('Enter')
      await expect(dialog).toContainText('当前接手')
      await click('记录进展')
      await choose('kind', 'impact')
      await fill('note', '<b>保留文本</b>')
      await submit()
      await expect(trigger).toBeFocused()
      await trigger.click()
      await expect(dialog).toContainText('<b>保留文本</b>')
      await click('交接事件')
      await choose('to', 'inc_admin')
      await fill('note', '重新核对下载速度')
      await fit(page)
      await submit()
      await expect(row).toContainText('当前接手 · 林可')
      await click('解决')
      await fill('resolution', fixed.resolution)
      await submit()
      await click('待复盘')
      await trigger.click()
      await click('发布复盘')
      await fill('impact', review.impact)
      await choose('causeStatus', 'investigating')
      await fill('cause', secret)
      await fill('recovery', review.recovery)
      await fill('title', title)
      await choose('owner', 'inc_dev')
      await fill('due', '2099-12-01')
      await fit(page)
      await page.screenshot({ path: info.outputPath('write-' + width + '.png') })
      await submit()
      await expect(row).toBeHidden()
      await click('待整改')
      await expect(row).toContainText('1 项待整改')
      await trigger.click()
      await expect(button('验证通过')).toHaveCount(0)
      await expect(dialog).toContainText('请先修订复盘')
      await click('修订复盘')
      await fill('reason', '已复现并交叉核实')
      await choose('causeStatus', 'confirmed')
      await fill('cause', '同步导出占用连接池')
      await submit()
      await trigger.click()
      await expect(dialog).toContainText('同步导出占用连接池')
      await fit(page)
      await page.screenshot({ path: info.outputPath('review-' + width + '.png') })
      await click('转为跟进收件')
      const preview = dialog.locator('.case-snippet')
      await expect(preview).toContainText(title)
      await expect(preview).not.toContainText(secret)
      const text = await preview.innerText()
      await submit('放入收件箱')
      await expect(row).toContainText('查看跟进收件')
      await trigger.click()
      await expect(button('转为跟进收件')).toHaveCount(0)
      await click('验证通过')
      await fill('note', '五家门店同时验证完成')
      await submit()
      await expect(row).toBeHidden()
      const saved = await s.read()
      expect(saved.actions[0]?.status).toBe('verified')
      expect(saved.updates).toHaveLength(2)
      expect(saved.reviews).toHaveLength(2)
      await click('已解决')
      await click('查看跟进收件')
      await expect(page.getByText(text, { exact: true }).first()).toBeVisible()
    },
  )
}
test('an external recovery retains entered text, locks the old form and can be reread', async ({
  page,
  request,
}) => {
  const s = await example(request)
  await enter(page, s.id)
  const { dialog, click, fill } = desk(page)
  await click('处置与复盘')
  await click('记录进展')
  await fill('note', '核对最新恢复')
  await s.write(fixed)
  await dialog.locator('button[type=submit]').click()
  await expect(dialog.getByRole('alert').first()).toContainText('已更新')
  await expect(dialog.getByLabel('进展说明')).toHaveValue('核对最新恢复')
  await expect(dialog.locator('button[type=submit]')).toBeDisabled()
  await click('返回')
  await expect(dialog).toContainText('尚未复盘')
  expect((await s.read()).updates).toEqual([])
})
test('owner evidence on a linked delivery and viewer access stay separate from operator decisions', async ({
  page,
  request,
  browser,
}) => {
  const s = await example(request)
  await s.write(fixed)
  await s.write(review)
  await enter(page, s.id, 'DEV', 'work/' + s.req + '/delivery')
  const { click, fill, submit, dialog } = desk(page)
  await click('处置与复盘')
  await expect(dialog).toContainText(title)
  await expect(dialog.getByText('验证通过')).toHaveCount(0)
  await click('提交进度')
  await fill('note', '回归记录 505')
  await submit()
  expect((await s.read()).actions[0]?.history[0]?.actor.id).toBe('inc_dev')
  const guest = await browser.newContext({ viewport: { width: 390, height: 780 } })
  const visitor = await guest.newPage()
  try {
    await enter(visitor, s.id, 'READ')
    await desk(visitor).click('处置与复盘')
    await expect(desk(visitor).dialog).toContainText('回归记录 505')
    for (const name of ['提交进度', '调整分工', '不再处理', '验证通过', '修订复盘'])
      await expect(desk(visitor).button(name)).toHaveCount(0)
    await fit(visitor)
  } finally {
    await guest.close()
  }
})

test('load retry and a disconnected save keep the log draft and idempotency key intact', async ({
  page,
  request,
}) => {
  const s = await example(request)
  await enter(page, s.id)
  const { dialog, click, fill, submit } = desk(page)
  await page.route('**/incidents/*/review', (route) => route.abort('failed'), { times: 1 })
  await click('处置与复盘')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await click('重新加载')
  await click('记录进展')
  await fill('note', '验证单次提交')
  const keys: string[] = []
  await page.route('**/INC/commands', (route) => {
    keys.push(route.request().headers()['idempotency-key']!)
    if (keys.length === 1) return route.abort('failed')
    return route.continue()
  })
  await dialog.locator('button[type=submit]').click()
  await expect(dialog.getByRole('alert')).toContainText('连接失败')
  await expect(dialog.locator('textarea')).toHaveValue('验证单次提交')
  await submit()
  expect(keys).toHaveLength(2)
  expect(keys[0]).toBeTruthy()
  expect(keys[0]).toBe(keys[1])
  expect((await s.read()).updates).toHaveLength(1)
})

test('SRE summary stays private until explicitly sent and results flag a later recovery', async ({
  page,
  request,
}, info) => {
  await page.setViewportSize({ width: 390, height: 890 })
  const s = await example(request)
  await s.develop()
  await s.write({ type: 'incident.log', kind: 'impact', note: '内部未确认的推测' })
  const worker = async (path: string, data: object) => {
    const reply = await request.post(privateUrl + '/api/runners/INC/' + path, {
      headers: { authorization: 'Bearer ' + testKey('INC_RUNNER_KEY') },
      data,
    })
    expect(reply.status(), await reply.text()).toBe(200)
    return reply.json()
  }
  // No provider connection. Only exercise the local server's SDK worker contract.
  const poll = () =>
    worker('poll', { instance: 'local-fixture', engines: ['codex', 'claude'], readOnly: true })
  expect(await poll()).toBeNull()
  await enter(page, s.id)
  const { dialog, click, fill, submit, choose } = desk(page)
  await click('处置与复盘')
  await click('SRE 只读分析')
  expect(await poll()).toBeNull()
  await expect(dialog).toContainText('事件摘要 · v2')
  await expect(dialog).toContainText('1 条记录')
  await expect(dialog).toContainText('供应商费用')
  await expect(dialog).not.toContainText(secret)
  await expect(dialog.locator('[name=role],[name=runtime],[name=mode],[name=taskId]')).toHaveCount(
    0,
  )
  await choose('engine', 'claude')
  const instruction = '仅核查下载恢复的条件'
  await fill('instruction', instruction)
  await fit(page)
  await page.screenshot({ path: info.outputPath('analysis-390.png') })
  await submit('提交执行')
  const lease = await poll()
  expect(lease).toMatchObject({ requirement: s.req, engine: 'claude', role: 'sre' })
  expect(lease.prompt).toContain(instruction)
  expect(lease.prompt).not.toContain(secret)
  expect(lease.prompt).not.toContain('内部未确认')
  expect(lease.prompt).not.toContain('延迟超过 30 秒')
  expect(JSON.parse(lease.prompt.split('\n').at(-1)).incident).toEqual({
    origin: 'manual',
    severity: 'critical',
    status: 'open',
    updateCount: 1,
  })
  await s.write(fixed)
  await worker('finish', {
    id: lease.id,
    lease: lease.lease,
    steps: [],
    completion: { status: 'succeeded', result: { summary: '请再次核查恢复状态', checkpoint } },
  })
  await expect(page).toHaveURL(/\/agents$/)
  await page.reload()
  await expect(page.locator('.case-evidence')).toContainText('需求或事件已更新')
  await expect(page.locator('.case-evidence')).toContainText('事件摘要 · v2')
  await fit(page, '.case-evidence')
  await click('查看关联事件')
  await expect(page.locator('.record.incident')).toContainText('已解决')
  expect((await s.read()).reviews.length).toBe(0)
})

test('an action reminder opens the exact event and only the operator feed receives the evidence request', async ({
  browser,
  page,
  request,
}, info) => {
  const s = await example(request)
  await s.write(fixed)
  await s.write(review)
  await page.setViewportSize({ width: 320, height: 760 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  async function feed(p: Page, role: string) {
    await enter(p, s.id, role, 'notifications')
    await p.getByLabel('通知来源').selectOption('incident')
    return p.locator('.nt-row').filter({ hasText: s.req })
  }
  const row = await feed(page, 'DEV')
  await expect(row).toContainText('你有 1 项待整改')
  await expect(row).toContainText('最早截止 2099-12-01')
  await expect(row).not.toContainText(secret)
  await expect(row).not.toContainText(title)
  await fit(page, '.nt-list')
  await page.screenshot({ path: info.outputPath('incident-notification-320.png') })
  await row.locator('.nt-open').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(privateUrl + '/#/INC/incidents/' + s.id + '/overview')
  const { click, fill, submit } = desk(page)
  await click('处置与复盘')
  await click('提交进度')
  await fill('note', '负载检查结果待核对')
  await submit()
  await page.goto(privateUrl + '/#/INC/notifications')
  await page.getByLabel('通知来源').selectOption('incident')
  await expect(row.locator('.nt-state')).toHaveText('已读')
  const c = await browser.newContext()
  try {
    const ops = await c.newPage()
    const inspect = await feed(ops, 'OPS')
    await expect(inspect).toContainText('待运维验证')
    await expect(inspect).not.toContainText('负载检查结果')
    await inspect.locator('.nt-open').click()
    await desk(ops).click('处置与复盘')
    await expect(desk(ops).dialog).toContainText('负载检查结果')
    await desk(ops).click('验证通过')
    await desk(ops).fill('note', '已核实')
    await desk(ops).submit()
    await page.reload()
    await page.getByLabel('通知来源').selectOption('incident')
    await expect(row).toHaveCount(0)
  } finally {
    await c.close()
  }
})

test('fresh VO-128 delivery, corrective queue and notifications point at the same response', async ({
  page,
}, info) => {
  const { click, dialog } = desk(page)
  await page.goto(freshUrl + '/#/VO/work/VO-128/delivery')
  await expect(page.locator('.record.incident')).toContainText('批量导出拖慢订单查询')
  await click('处置与复盘')
  await expect(dialog.locator('.case-action')).toHaveCount(2)
  await expect(dialog).toContainText('310 毫秒')
  await dialog.locator('.case-ledger summary').click()
  await expect(dialog.locator('details.case-ledger')).toContainText('请接班同事复核')
  await page.screenshot({ path: info.outputPath('sample.png') })
  await page.goto(freshUrl + '/#/VO/incidents')
  await click('待整改')
  await expect(page.locator('.record.incident')).toContainText('2 项待整改')
  await page.goto(freshUrl + '/#/VO/notifications')
  await page.getByLabel('通知来源').selectOption('incident')
  await expect(page.locator('.nt-row').filter({ hasText: '批量导出拖慢订单查询' })).toHaveCount(2)
})
