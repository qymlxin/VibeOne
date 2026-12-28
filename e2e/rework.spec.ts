import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, testKey } from '../tests/fixtures.ts'
import type { Requirement } from '../packages/contracts/model.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const key = (role: string) => testKey('USER_REWORK_' + role)
const api = privateUrl + '/api/projects/REWORK/'
const proof = '提交 5bf29a · <em>应保持纯文本</em>\n内部依据'
const checkDetail = '内部测试正文禁止转贴'
const reason = '请修复跨门店订单混入，再复测离职账号。'
const labels = [
  '按门店筛选订单',
  '导出参数校验',
  '门店权限校验',
  '多门店导出回归',
  '统一下载文件名',
]
const edges = [[], [0], [0], [1, 2], []]
const approve = { type: 'review.decide', outcome: 'approve', reason: '范围已核对' }
const back = { type: 'review.decide', outcome: 'return', reason, reopened: ['T-1'] }

async function setup(
  page: Page,
  title: string,
  stage: 'development' | 'codeReview' | 'acceptance',
) {
  const post = async (payload: object, role: string) => {
    const res = await page.request.post(api + 'commands', {
      data: payload,
      headers: { authorization: 'Bearer ' + key(role), 'Idempotency-Key': randomUUID() },
    })
    expect(res.status(), await res.text()).toBe(200)
    return res.json()
  }
  const created = await post(
    {
      type: 'requirement.create',
      items: [],
      value: {
        ...sampleBrief,
        title,
        owner: 'rework_product',
        criteria: [
          '只含所选门店订单',
          '离职账号不得导出',
          '导出耗时小于 30 秒',
          '文件名匹配业务时区',
        ],
      },
    },
    'PRODUCT',
  )
  const id = String(created.id)
  const url = privateUrl + '/#/REWORK/work/' + id + '/'
  const path = api + 'requirements/' + id
  async function read(): Promise<Requirement> {
    const res = await page.request.get(path, {
      headers: { authorization: 'Bearer ' + key('ADMIN') },
    })
    expect(res.status(), await res.text()).toBe(200)
    return (await res.json()).item
  }
  async function act(change: object, role = 'DEV') {
    return post({ ...change, id, version: (await read()).version }, role)
  }
  await act({ type: 'requirement.confirm' }, 'PRODUCT')
  await act({ type: 'design.save', value: sampleDesign })
  await act({
    type: 'task.import',
    items: labels.map((title, i) => ({ title, role: 'backend', after: edges[i] })),
    owners: ['rework_dev', 'rework_admin', 'rework_dev', 'rework_dev', 'rework_dev'],
  })
  await act({ type: 'review.submit' }, 'PRODUCT')
  await act(approve, 'QA')
  const done = async (i: number, evidence?: string) =>
    act(
      {
        type: 'task.move',
        taskId: 'T-' + i,
        status: 'done',
        evidence: evidence ?? (i === 1 ? proof : '完成记录 ' + i),
      },
      i === 2 ? 'ADMIN' : 'DEV',
    )
  if (stage !== 'development') {
    for (let i = 1; i <= 5; i++) await done(i)
    await act({ type: 'review.submit', evidence: 'PR #88' })
    if (stage === 'acceptance') await act(approve, 'QA')
  }
  const login = async (browser: Page, role = 'QA', tab = 'tasks') => {
    const { click } = desk(browser)
    await browser.goto(url + tab)
    await browser.locator('.access form').waitFor()
    if (!(await browser.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
    await browser.getByLabel('访问密钥').fill(key(role))
    await click('登录')
    await expect(browser.locator('main h1')).toHaveText(title)
  }
  return { url, path, read, act, done, login }
}

async function fit(page: Page, selector = '.rw-record') {
  const overflow = await page
    .locator(
      'main,.content,.dialog,.form-fields,.actions,.rw-preview,.rw-pick,.rw-record,.rw-task,.rw-proof,.rw-standards',
    )
    .evaluateAll((nodes) =>
      nodes
        .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 1)
        .map((n) => [n.className, n.clientWidth, n.scrollWidth]),
    )
  expect(overflow).toEqual([])
  const report = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('acceptance previews direct and downstream work, links to a task and preserves the prior review', async ({
  page,
}, info) => {
  const { click, dialog, button, fill, submit, check } = desk(page)
  const item = await setup(page, '订单按门店导出', 'acceptance')
  await item.login(page, 'QA', 'overview')
  await check(1, checkDetail, 'failed')
  await check(2, '等待测试账号', 'blocked')
  await check(3, '31 秒', 'failed')
  await check(3, '24 秒', 'passed', true)
  await click('记录验收')
  const preview = dialog.locator('.rw-preview')
  const boxes = preview.getByRole('checkbox')
  await expect(preview).toContainText('1 · 未通过')
  await expect(preview).toContainText('2 · 受阻')
  await expect(preview).toContainText('4 · 未检查')
  await expect(preview).not.toContainText('耗时')
  await expect(preview).not.toContainText(checkDetail)
  await expect(preview).not.toContainText('内部依据')
  await fill('reason', reason)
  await click('确认退回')
  await expect(dialog).toContainText('请至少选择一项需要返工的任务')
  await boxes.first().focus()
  await page.keyboard.press('Space')
  await expect(preview).toContainText('直接选择 1 项 · 下游 3 项 · 失效证据 4 份')
  await expect(boxes.nth(1)).not.toBeChecked()
  await expect(preview.locator('.rw-unaffected')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(boxes.nth(1)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(preview).toContainText('直接选择 2 项 · 下游 2 项 · 失效证据 4 份')
  await expect(preview).toContainText('韩旭')
  await fit(page, '.rw-preview')
  await page.screenshot({ path: info.outputPath('rw-review.png') })
  const reads: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/rework/')) reads.push(req.url())
  })
  await submit('确认退回')
  await expect(page).toHaveURL(item.url + 'tasks')
  const record = page.locator('.rw-current')
  await expect(record).toContainText(reason)
  await expect(record.locator('.rw-direct')).toHaveCount(2)
  await expect(record.locator('.rw-linked')).toHaveCount(2)
  await expect(record).not.toContainText('T-5')
  await expect(record).not.toContainText(checkDetail)
  await expect(record).not.toContainText('内部依据')
  expect(reads).toHaveLength(0)
  const after = await item.read()
  expect(after.decisions.at(-1)?.rework?.selected).toEqual(['T-1', 'T-2'])
  expect(after.tasks.map((t) => t.status)).toEqual(['todo', 'todo', 'todo', 'todo', 'done'])
  expect(after.checks).toBeUndefined()
  const source = record.locator('.rw-proof').first()
  const endpoint = item.path + '/rework/' + after.version + '/T-1'
  await page.route(endpoint, (route) => route.fulfill({ status: 404, body: '{}' }), { times: 1 })
  await source.getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(source).toContainText('原证据暂不可用')
  expect(reads).toEqual([endpoint])
  await page.keyboard.press('Enter')
  await expect(source).toContainText('内部依据')
  await expect(source.locator('em')).toHaveCount(0)
  await expect(source).toContainText('SHA-256')
  await fit(page)
  await page.screenshot({ path: info.outputPath('rw-record.png') })
  await page.keyboard.press('Space')
  await expect(source).not.toContainText('内部依据')
  await button('T-4 · 多门店导出回归').click()
  await expect(page).toHaveURL(item.url + 'tasks/T-4')
  await expect(page.getByLabel('当前任务 T-4')).toBeFocused()
  await button('T-4 · 多门店导出回归').click()
  await expect(page.getByLabel('当前任务 T-4')).toBeFocused()
  await click('查看评审记录')
  await expect(page).toHaveURL(item.url + 'design')
  await expect(page.getByRole('heading', { name: '评审记录', exact: true })).toBeFocused()
  const history = page.locator('.rw-record')
  await expect(history).not.toContainText('当前已完成')
  await history.locator('summary').first().click()
  await history.locator('.rw-proof button').first().click()
  await expect(history).toContainText('内部依据')
  expect(reads).toEqual([endpoint, endpoint, endpoint])
  await expect(history).not.toContainText(checkDetail)
})

test('manual reopening shows all affected owners at 320 px, clears live evidence and permits a clean resubmission', async ({
  page,
  browser,
}, info) => {
  const item = await setup(page, '门店导出回归', 'development')
  await item.done(1)
  await item.done(2)
  await item.act({ type: 'task.move', taskId: 'T-3', status: 'doing' })
  await item.done(5)
  const initial = await item.read()
  const { click, dialog, submit, fill } = desk(page)
  await item.login(page, 'DEV')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 720 })
  const card = page.locator('.task-detail')
  const open = card.first().getByRole('button', { name: '重开', exact: true })
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('直接选择 1 项 · 下游 3 项 · 失效证据 2 份')
  await expect(dialog).toContainText('韩旭 · 已完成')
  await expect(dialog).toContainText('陈舟 · 进行中')
  await expect(dialog).toContainText('陈舟 · 待开始')
  await expect(dialog).not.toContainText('T-5')
  await expect(dialog).not.toContainText('内部依据')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await fit(page, '.rw-preview')
  await page.screenshot({ path: info.outputPath('rw-manual-phone.png') })
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  expect(await item.read()).toEqual(initial)
  await open.click()
  await submit('重开任务')
  const record = page.locator('.rw-current')
  await expect(record).toContainText('最近手动重开')
  await expect(record.locator('.rw-proof')).toHaveCount(2)
  await expect(card.first()).not.toContainText('内部依据')
  await expect(card.nth(1)).toContainText('等待前置')
  await expect(record.locator('.rw-task').nth(1)).toContainText('等待前置')
  await expect(card.last()).toContainText('完成记录 5')
  const viewer = await browser.newPage()
  try {
    await item.login(viewer, 'VIEWER')
    await expect(viewer.locator('.rw-current')).toContainText('最近手动重开')
    await expect(desk(viewer).button('重开')).toHaveCount(0)
    await expect(desk(viewer).button('完成')).toHaveCount(0)
    await viewer.locator('.rw-proof button').first().click()
    await expect(viewer.locator('.rw-current')).toContainText('内部依据')
  } finally {
    await viewer.close()
  }
  await record.locator('.rw-proof button').first().click()
  await expect(record).toContainText('内部依据')
  await record.scrollIntoViewIfNeeded()
  await fit(page)
  await page.screenshot({ path: info.outputPath('rw-current-phone.png') })
  await record.locator('.rw-proof button').first().click()
  await record.getByRole('button', { name: 'T-1 · 按门店筛选订单' }).click()
  await expect(card.first()).toBeFocused()
  for (let n = 0; n < 4; n++) {
    await card.nth(n).getByRole('button', { name: '完成', exact: true }).click()
    await fill('evidence', '重测 ' + (n + 1))
    await submit('完成任务')
    await expect(record).toContainText('当前已完成 ' + (n + 1) + ' 项')
  }
  await click('提交代码评审')
  await fill('evidence', 'PR #90')
  await submit('提交代码评审')
  expect((await item.read()).lastManualRework).toBeUndefined()
  await page.goto(item.url + 'tasks')
  await expect(card.first()).toContainText('重测 1')
  await expect(record).toHaveCount(0)
})

test('a stale return cannot reuse an old preview and a new submission keeps prior review proof', async ({
  page,
}, info) => {
  const item = await setup(page, '核对返工范围', 'codeReview')
  const { click, dialog, choose, fill, submit } = desk(page)
  await item.login(page, 'QA')
  await click('评审代码')
  await choose('outcome', 'return')
  const boxes = dialog.getByRole('checkbox')
  await boxes.nth(2).check()
  await expect(dialog).toContainText('直接选择 1 项 · 下游 1 项 · 失效证据 2 份')
  await item.act(
    { type: 'review.open', anchor: 'task:T-1', note: '请核对门店 3 的导出权限' },
    'PEER',
  )
  await fill('reason', '依据旧版本的退回')
  await click('确认退回')
  await expect(dialog).toContainText('内容已更新')
  expect((await item.read()).stage).toBe('codeReview')
  await page.reload()
  await click('评审代码')
  await boxes.nth(2).check()
  await fill('reason', reason)
  await submit('确认退回')
  const record = page.locator('.rw-current')
  await expect(record).toContainText('代码评审退回')
  await expect(record).not.toContainText('T-1')
  await expect(record).not.toContainText('依据旧版本')
  await expect(record.locator('.rw-standards')).toHaveCount(0)
  const old = (await item.read()).decisions.at(-1)
  expect(old?.reopened).toEqual(['T-3', 'T-4'])
  await item.act(
    { type: 'task.reassign', taskId: 'T-3', owner: 'rework_admin', reason: '由原接口负责人复核' },
    'PRODUCT',
  )
  await page.reload()
  await expect(record.locator('.rw-task').first()).toContainText('当前 · 韩旭')
  await expect(record.locator('.rw-task').first()).toContainText('重开前 · 陈舟')
  await item.done(3, '修正权限校验')
  await item.done(4, '回归通过')
  await item.act({ type: 'review.submit', evidence: 'PR #91' })
  await page.reload()
  await expect(page.locator('.rv-panel')).toContainText('代码评审')
  await expect(record).toHaveCount(0)
  await page.goto(item.url + 'design')
  const archive = page.locator('.rw-record')
  await archive.locator('summary').first().click()
  await archive.locator('.rw-proof button').first().click()
  await expect(archive).toContainText('完成记录 3')
  await expect(archive).not.toContainText('修正权限校验')
  await page.setViewportSize({ width: 320, height: 680 })
  await archive.scrollIntoViewIfNeeded()
  await fit(page)
  await page.screenshot({ path: info.outputPath('rw-archive-phone.png') })
})

test('withdrawal hides active guidance and old return summaries never infer direct selections', async ({
  page,
}) => {
  const item = await setup(page, '保留历史退回记录', 'acceptance')
  await item.act(back, 'QA')
  await item.login(page, 'VIEWER')
  const record = page.locator('.rw-current')
  await expect(record).toContainText('验收退回')
  await item.act({ type: 'requirement.withdraw', iteration: null, reason: '调整优先级' }, 'PRODUCT')
  await page.reload()
  await expect(page.locator('main h1')).toHaveText('保留历史退回记录')
  await expect(record).toHaveCount(0)
  await page.goto(item.url + 'design')
  await expect(page.locator('.rw-record')).toHaveCount(1)
  await item.act({ type: 'requirement.restore', reason: '继续开发权限校验' }, 'PRODUCT')
  await page.goto(item.url + 'tasks')
  await page.reload()
  await expect(record).toContainText(reason)
  // Simulate the pre-upgrade JSON shape on this member's read only.
  await page.route(item.path, async (route) => {
    const response = await route.fetch()
    const detail = await response.json()
    delete detail.item.decisions.at(-1).rework
    await route.fulfill({ response, json: detail })
  })
  await page.reload()
  await expect(record).toContainText('旧记录仅保留影响范围')
  await expect(record.locator('.rw-task')).toHaveCount(4)
  await expect(record.locator('.rw-direct,.rw-linked,.rw-proof')).toHaveCount(0)
  await expect(record).toContainText(reason)
  await expect(desk(page).button('重开')).toHaveCount(0)
  await expect(desk(page).button('记录验收')).toHaveCount(0)
})
