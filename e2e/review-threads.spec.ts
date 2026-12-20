import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { planTasks, sampleDesign, sampleBrief, sampleScreen, testKey } from '../tests/fixtures.ts'
import { privateUrl } from './urls.ts'
import { desk } from './support.ts'

const note = '下载断开时请复验，保留 <b>当前记录</b>。'
async function seed(request: APIRequestContext, issue = false, project = 'FIND') {
  const api = privateUrl + '/api/projects/' + project + '/'
  async function send(role: string, data: object) {
    const r = await request.post(api + 'commands', {
      data,
      headers: {
        authorization: 'Bearer ' + testKey('USER_FINDING_' + role),
        'Idempotency-Key': randomUUID(),
      },
    })
    expect(r.status(), await r.text()).toBe(200)
    return (await r.json()) as { id: string; version: number }
  }
  const { id, version } = await send('ADMIN', {
    type: 'requirement.create',
    value: { ...sampleBrief, owner: 'finding_admin' },
    items: [],
  })
  const get = async () => {
    const r = await request.get(api + 'requirements/' + id, {
      headers: { authorization: 'Bearer ' + testKey('USER_FINDING_QA') },
    })
    expect(r.status()).toBe(200)
    return (await r.json()).item
  }
  let current = version
  async function apply(data: object, role = 'ADMIN') {
    current = (await send(role, { id, version: current, ...data })).version
  }
  await apply({ type: 'requirement.confirm' })
  await apply({ type: 'design.save', value: { ...sampleDesign, screens: [sampleScreen] } })
  await apply({
    type: 'design.verify',
    designRevision: 1,
    verdict: 'pass',
    notes: '演练布局及错误重试',
    report: { checked: 8, navigated: true, retried: true, issues: [] },
  })
  await apply({ type: 'task.import', items: planTasks, owner: 'finding_admin' })
  await apply({ type: 'review.submit' })
  if (issue) await apply({ type: 'review.open', note, anchor: 'screen:0' }, 'QA')
  return {
    id,
    get,
    apply,
    refresh: async () => {
      current = (await get()).version
    },
  }
}
async function enter(page: Page, id: string, role: string, project = 'FIND') {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/' + project + '/work/' + id + '/design')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_FINDING_' + role))
  await click('登录')
  const board = page.locator('.finding-board')
  await expect(board).toBeVisible()
  return board
}
async function fit(page: Page, selector = '.finding-board') {
  const wide = await page
    .locator('.finding-board,.finding,.dialog,.finding-actions,.finding-history,.finding-selection')
    .evaluateAll((els) =>
      els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    )
  expect(wide).toEqual([])
  const { violations } = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary])).toEqual([])
}
for (const width of [1440, 320]) {
  test(
    'independent findings survive rework and keep AI optional at ' + width + ' px',
    async ({ page, request }, info) => {
      await page.setViewportSize({ width, height: 890 })
      await page.emulateMedia({
        colorScheme: width === 320 ? 'dark' : 'light',
        reducedMotion: 'reduce',
      })
      const item = await seed(request)
      const board = await enter(page, item.id, 'QA')
      const { button, dialog, click, choose, fill, submit } = desk(page)
      await expect(board).toContainText('本轮还没有问题')
      await click('提出问题')
      await choose('anchor', 'screen:0')
      await fill('note', note)
      await fit(page, '[role=dialog]')
      await submit('记录问题')
      await expect(board).toContainText(note)
      await expect(board.locator('b')).toHaveCount(0)
      await fit(page)
      await board.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('findings.png') })
      await click('评审方案')
      await expect(dialog.locator('option[value="approve"]')).toBeDisabled()
      await click('查看问题')
      await expect(board).toBeFocused()
      await click('用 AI 分析 R-1')
      await expect(dialog.locator('[name=instruction]')).toHaveValue(/下载断开/)
      await expect(button('提交执行')).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(button('用 AI 分析 R-1')).toBeFocused()
      await click('评审方案')
      await fill('reason', '请修订并重新验证')
      await submit('确认退回')
      await expect(board).toContainText('重新送审')
      await expect(button('核对并解决 R-1')).toHaveCount(0)
      await item.refresh()
      await item.apply({ type: 'design.save', value: sampleDesign })
      await item.apply({ type: 'review.submit' })
      await page.reload()
      await click('查看 v1')
      await expect(board).toContainText('历史版本')
      await expect(button('回复 R-1')).toHaveCount(0)
      await click('评审方案')
      await click('查看问题')
      await expect(board).toBeFocused()
      await expect(page.getByLabel('选择方案版本')).toHaveValue('2')
      await click('回复 R-1')
      await fill('note', '重试记录待核对')
      await submit()
      await expect(board).toContainText('1 条跟进')
      await click('用 AI 分析 R-1')
      await expect(dialog.locator('[name=instruction]')).not.toHaveValue(/重试记录待核对/)
      await page.keyboard.press('Escape')
      await click('核对并解决 R-1')
      await fill('note', '核对后一致')
      await submit('确认解决')
      await expect(board).toContainText('已全部解决')
      await board.locator('.finding-archive>summary').click()
      await board.locator('.finding-history>summary').click()
      await expect(board).toContainText('核对后一致')
      await fit(page)
      await click('重开 R-1')
      await fill('note', '补测弱网')
      await submit('确认重开')
      await expect(board).toContainText('待核对')
      await click('核对并解决 R-1')
      await fill('note', '已补测')
      await submit()
      await click('评审方案')
      await expect(dialog.locator('option[value="approve"]')).toBeEnabled()
      await fill('reason', '符合预期')
      await submit('确认通过')
      await expect.poll(async () => (await item.get()).stage).toBe('development')
      expect((await item.get()).findings[0].events).toHaveLength(4)
    },
  )
}

test('a submitter can reply but cannot sign off and stale input survives', async ({
  page,
  request,
}) => {
  const item = await seed(request, true)
  const board = await enter(page, item.id, 'ADMIN')
  const { button, dialog, click, fill } = desk(page)
  await expect(board).toContainText('请由其他评审人核对')
  await expect(button('核对并解决 R-1')).toHaveCount(0)
  await click('回复 R-1')
  await fill('note', '本地未提交的复测')
  await item.apply(
    { type: 'review.respond', finding: 'R-1', action: 'reply', note: '并发更新' },
    'QA',
  )
  await click('记录回复')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.locator('[name=note]')).toHaveValue('本地未提交的复测')
  expect((await item.get()).findings[0].events).toHaveLength(1)
})
test('read-only reviewers see evidence without update or agent actions', async ({
  page,
  request,
}) => {
  const item = await seed(request, true)
  const board = await enter(page, item.id, 'READ')
  await expect(board).toContainText('仅可查看')
  await expect(board).toContainText(note)
  await expect(board.getByRole('button')).toHaveCount(0)
})

test('the isolated lease receives only the edited draft after explicit submission', async ({
  page,
  request,
}) => {
  const item = await seed(request, true, 'FASK')
  await item.apply({
    type: 'review.respond',
    finding: 'R-1',
    action: 'reply',
    note: '内部回复不得外发',
  })
  const post = async (path: string, data: object) => {
    const response = await request.post(privateUrl + '/api/runners/FASK/' + path, {
      data,
      headers: { authorization: 'Bearer ' + testKey('FASK_RUNNER_KEY') },
    })
    expect(response.status(), await response.text()).toBe(200)
    return response.json()
  }
  // This fixture claims and interrupts a local test lease. No SDK transport is used.
  const poll = () =>
    post('poll', { instance: 'read-only-fixture', engines: ['claude'], readOnly: true })
  expect(await poll()).toBeNull()
  const board = await enter(page, item.id, 'QA', 'FASK')
  const { click, dialog, submit, fill } = desk(page)
  await click('概览')
  await click('评审方案')
  await click('查看问题')
  await expect(board).toBeFocused()
  await click('用 AI 分析 R-1')
  expect(await poll()).toBeNull()
  await expect(dialog.locator('[name=engine]')).toHaveValue('claude')
  await expect(dialog.locator('[name=instruction]')).toHaveValue(/下载断开/)
  const edited = '只核对断线后的恢复步骤'
  await fill('instruction', edited)
  await submit('提交执行')
  const job = await poll()
  expect(job).toMatchObject({
    requirement: item.id,
    project: 'FASK',
    engine: 'claude',
    role: 'reviewer',
  })
  expect(job.prompt).toContain(edited)
  expect(job.prompt).not.toContain(note)
  expect(job.prompt).not.toContain('内部回复不得外发')
  expect(
    await post('finish', {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'failed', error: 'interrupted' },
    }),
  ).toEqual({ status: 'interrupted' })
  const after = await item.get()
  expect(after.stage).toBe('review')
  expect(after.findings[0].events.map((e: { action: string }) => e.action)).toEqual(['reply'])
})

test('a deduplicated finding opens its review, keeps a private receipt and retires after resolution', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 360, height: 800 })
  const item = await seed(request, true)
  const board = await enter(page, item.id, 'ADMIN')
  const inbox = async () => {
    await page.goto(privateUrl + '/#/FIND/notifications')
    await page.getByLabel('通知来源').selectOption('finding')
    await expect(page.getByLabel('通知来源')).toHaveValue('finding')
  }
  await inbox()
  const row = page.locator('.nt-row').filter({ has: page.getByText(item.id, { exact: true }) })
  const open = row.locator('.nt-open')
  await expect(row).toHaveCount(1)
  await expect(open).toContainText('1 项问题待核对')
  await expect(open).not.toContainText(note)
  await expect(row).not.toHaveClass(/nt-read/)
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(board).toContainText(note)
  await inbox()
  await expect(row).toHaveClass(/nt-read/)
  await item.apply(
    { type: 'review.respond', finding: 'R-1', action: 'resolve', note: '已确认' },
    'QA',
  )
  const wait = page.waitForResponse((r) => r.url().includes('/notifications') && r.ok())
  await page.reload()
  await wait
  await page.getByLabel('通知来源').selectOption('finding')
  await expect(row).toHaveCount(0)
})

test('a reader compares two real submissions across an intervening draft without disclosing current completion evidence', async ({
  page,
  request,
}, info) => {
  const sample = await seed(request)
  const why = '请在地址变化时保留原有优惠。'
  await sample.apply({ type: 'review.decide', outcome: 'return', reason: why }, 'QA')
  const revised = {
    ...sampleDesign,
    solution: '使用导出队列，保留 <b>现有过滤条件</b>。',
    screens: [{ ...sampleScreen, error: '网络未连接，稍后再试。' }],
  }
  await sample.apply({ type: 'design.save', value: revised })
  await sample.apply({
    type: 'task.save',
    taskId: 'T-1',
    value: {
      title: '核对导出项与优惠',
      role: 'backend',
      owner: 'finding_admin',
      dependencies: [],
      criterionIndices: [0, 1],
    },
  })
  await sample.apply({ type: 'design.save', value: revised })
  await sample.apply({
    type: 'design.verify',
    designRevision: 3,
    verdict: 'pass',
    notes: '第二轮测试通过',
    report: { checked: 8, navigated: true, retried: true, issues: [] },
  })
  await sample.apply({ type: 'review.submit' })
  await sample.apply({ type: 'review.decide', outcome: 'approve', reason: '复核通过' }, 'QA')
  await sample.apply({
    type: 'task.move',
    taskId: 'T-1',
    status: 'done',
    evidence: 'LIVE-EVIDENCE-LATER',
  })
  await page.goto(privateUrl + '/#/FIND/work/' + sample.id + '/design')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await desk(page).click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_FINDING_READ'))
  await desk(page).click('登录')
  await expect(page.getByLabel('选择方案版本', { exact: true })).toHaveValue('3')
  const actual = await sample.get()
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(r.method())
  })
  const panel = page.getByRole('region', { name: '方案版本对比' })
  const toggle = page.getByRole('button', { name: /^对比方案/ })
  const base = panel.getByLabel('对比基准版本')
  const select = page.getByLabel('选择方案版本', { exact: true })
  await toggle.focus()
  await page.keyboard.press('Enter')
  await expect(base).toHaveValue('1')
  await expect(panel).toContainText(why)
  await expect(panel).toContainText('<b>现有过滤条件</b>')
  await expect(panel.locator('.dc-field mark b')).toHaveCount(0)
  await expect(panel).not.toContainText('LIVE-EVIDENCE-LATER')
  await expect(panel).toContainText('第二轮测试通过')
  await expect(panel).toContainText('核对导出项与优惠')
  await fit(page, '.dc')
  await page.screenshot({ path: info.outputPath('comparison-wide.png') })
  await panel.getByRole('button', { name: /^任务计划/ }).click()
  await expect(panel.locator('.dc-line')).toHaveCount(1)
  await expect(panel.locator('.dc-line')).toContainText('1、2')
  await desk(page).click('切换主题')
  await page.setViewportSize({ width: 320, height: 755 })
  await fit(page, '.dc')
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('comparison-phone.png') })
  await base.selectOption('2')
  await expect(panel.getByRole('button', { name: /^任务计划/ })).toBeDisabled()
  await expect(panel).not.toContainText(why)
  await expect(panel).not.toContainText('核对导出项与优惠')
  await panel.getByRole('button', { name: /^方案说明/ }).click()
  await expect(panel.locator('.dc-empty')).toContainText('没有变化')
  await panel.getByRole('checkbox', { name: '包含未变项' }).check()
  await expect(panel.locator('.dc-line')).toHaveCount(3)
  await panel.getByRole('button', { name: '查看基准全文' }).click()
  await expect(select).toBeFocused()
  await expect(select).toHaveValue('2')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await select.selectOption('1')
  await expect(toggle).toHaveCount(0)
  await select.selectOption('3')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(writes).toEqual([])
  expect((await sample.get()).version).toBe(actual.version)
})

test('the checkout demo highlights the return reason and its revised tasks', async ({ page }) => {
  await page.goto('/#/VO/work/VO-127/design')
  const compare = page.getByRole('region', { name: '方案版本对比' })
  await compare.locator('.dc-trigger').click()
  await expect(compare.getByLabel('对比基准版本')).toHaveValue('1')
  await expect(compare.locator('.dc-return')).toContainText('请保留结算草稿')
  await expect(compare).toContainText('已选优惠')
  await compare.getByRole('button', { name: /^任务计划/ }).click()
  await expect(compare.locator('.dc-line')).toHaveCount(2)
  await expect(compare).toContainText('1、2')
})
