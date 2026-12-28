import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, testKey } from '../tests/fixtures.ts'
import type { Requirement } from '../packages/contracts/model.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const api = privateUrl + '/api/projects/COVERAGE/'
const key = (role: string) => testKey('USER_COVERAGE_' + role)
const standards = [
  '仅导出所选门店',
  '离职账号没有下载权限',
  '导出耗时小于 30 秒',
  '下载操作有审计记录',
]
const save = (title: string, criterionIndices: number[], taskId?: string) => ({
  type: 'task.save',
  taskId,
  value: { title, criterionIndices, owner: 'coverage_dev', role: 'backend', dependencies: [] },
})

async function setup(page: Page, title: string, criteria = standards) {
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
      value: { ...sampleBrief, title, owner: 'coverage_product', criteria },
    },
    'PRODUCT',
  )
  const id = String(created.id)
  const path = api + 'requirements/' + id
  const url = privateUrl + '/#/COVERAGE/work/' + id + '/'
  async function read(): Promise<Requirement> {
    const res = await page.request.get(path, {
      headers: { authorization: 'Bearer ' + key('ADMIN') },
    })
    expect(res.status(), await res.text()).toBe(200)
    return (await res.json()).item
  }
  const act = async (payload: object, role = 'DEV') =>
    post({ ...payload, id, version: (await read()).version }, role)
  await act({ type: 'requirement.confirm' }, 'PRODUCT')
  await act({ type: 'design.save', value: sampleDesign })
  const login = async (browser: Page, role = 'DEV', tab = 'tasks') => {
    const { click } = desk(browser)
    await browser.goto(url + tab)
    await browser.locator('.access form').waitFor()
    if (!(await browser.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
    await browser.getByLabel('访问密钥').fill(key(role))
    await click('登录')
    await expect(browser.locator('main h1')).toHaveText(title)
  }
  return { url, path, read, act, login }
}
async function fit(page: Page, selector = '.cm-panel') {
  const overflow = await page
    .locator(
      'main,.content,.dialog,.form-fields,.actions,.cm-panel,.cm-count,.cm-choice,.cm-pick,.cm-links,.cm-links li,.cm-row,.cm-title,.cm-top,.rw-proof,.qa-row',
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
test('design links are explicit, optional and frozen independently for each submitted plan', async ({
  page,
  browser,
}, info) => {
  const item = await setup(page, '门店导出计划', [
    standards[0]!,
    standards[0]!,
    ...standards.slice(2),
  ])
  await item.login(page)
  const { click, dialog, fill, submit, button } = desk(page)
  const panel = page.locator('main .cm-panel')
  const heading = panel.locator('summary')
  const picker = dialog.locator('.cm-pick summary')
  const choices = dialog.locator('[name=criterionIndices]')
  await expect(heading).toContainText('0 / 4 已关联')
  await click('新建任务')
  await fill('title', '筛选门店')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await picker.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(choices.first()).toBeFocused()
  await page.keyboard.press('Space')
  await expect(choices.nth(1)).not.toBeChecked()
  await choices.nth(2).check()
  await expect(picker).toContainText('已选 2 条')
  await fit(page, '.cm-pick')
  await page.screenshot({ path: info.outputPath('cm-picker.png') })
  await picker.click()
  await submit('添加任务')
  await expect(heading).toContainText('2 / 4 已关联')
  await click('新建任务')
  await fill('title', '门店权限回归')
  await picker.click()
  await expect(dialog.locator('.cm-choice').first()).toContainText('其他关联 1 项')
  await choices.first().check()
  await submit('添加任务')
  await heading.focus()
  await page.keyboard.press('Enter')
  await expect(panel).toContainText('未关联 2 条')
  await expect(panel.locator('.cm-toggle').first()).toContainText('关联 2 项任务')
  await page.keyboard.press('Tab')
  await expect(button('只看未关联')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(panel.locator('.cm-row')).toHaveCount(2)
  await expect(panel.locator('.cm-row').first()).toContainText('标准 2')
  await click('查看全部标准')
  await panel.locator('.cm-toggle').first().click()
  await fit(page)
  await page.screenshot({ path: info.outputPath('cm-tasks.png') })
  await panel.getByRole('button', { name: 'T-2 · 门店权限回归' }).click()
  await expect(page).toHaveURL(item.url + 'tasks/T-2')
  await expect(page.getByLabel('当前任务 T-2')).toBeFocused()
  await click('编辑 T-1')
  await picker.click()
  await choices.first().uncheck()
  await expect(dialog.locator('.cm-loss')).toHaveCount(0)
  await choices.nth(2).uncheck()
  await expect(dialog.locator('.cm-loss')).toContainText('标准 3 将没有关联任务')
  await page.keyboard.press('Escape')
  await expect(button('编辑 T-1')).toBeFocused()
  await click('提交方案')
  await expect(dialog.locator('.cm-count')).toContainText('2 / 4 已关联')
  await submit('提交方案评审')
  const original = (await item.read()).designs[0]!.submittedPlan
  expect(original?.map((t) => t.criterionIndices)).toEqual([[0, 2], [0]])
  await item.act({ type: 'review.decide', outcome: 'return', reason: '调整分工' }, 'QA')
  await page.reload()
  await expect(heading).toContainText('送审时覆盖')
  await heading.click()
  await panel.locator('.cm-toggle').first().click()
  await expect(panel.locator('.cm-links li button')).toHaveCount(0)
  await click('查看当前任务')
  await click('编辑 T-1')
  await picker.click()
  await fill('title', '改为仅核对权限结果')
  await choices.first().uncheck()
  await choices.nth(1).check()
  await choices.nth(2).uncheck()
  await submit('保存任务')
  await click('移除 T-2')
  await expect(dialog.locator('.cm-loss')).toContainText('标准 1 将没有关联任务')
  await submit('移除任务')
  await expect(heading).toContainText('1 / 4 已关联')
  await item.act({ type: 'design.save', value: { ...sampleDesign, validation: '核对变更范围' } })
  await item.act({ type: 'review.submit' }, 'PRODUCT')
  await page.goto(item.url + 'design')
  await page.reload()
  const versions = page.getByLabel('选择方案版本')
  await expect(versions).toHaveValue('2')
  await expect(heading).toContainText('1 / 4 已关联')
  await versions.selectOption('1')
  await expect(heading).toContainText('2 / 4 已关联')
  await heading.click()
  await panel.locator('.cm-toggle').first().click()
  await expect(panel).toContainText('门店权限回归')
  await expect(panel).not.toContainText('改为仅核对权限结果')
  await expect(panel.locator('.cm-links li button')).toHaveCount(0)
  const reviewer = await browser.newPage()
  try {
    await item.login(reviewer, 'QA', 'design')
    const qa = desk(reviewer)
    await qa.click('评审方案')
    await expect(qa.dialog.locator('.cm-count')).toContainText('未关联 3 条')
    await qa.dialog.locator('.cm-panel summary').click()
    await qa.dialog.getByRole('button', { name: '只看未关联' }).click()
    await expect(qa.dialog.locator('.cm-row')).toHaveCount(3)
    await qa.fill('reason', '已查看剩余未关联条目')
    await qa.submit('确认通过')
    await expect(reviewer.locator('.task-detail')).toHaveCount(1)
    expect((await item.read()).stage).toBe('development')
    expect((await item.read()).designs[0]?.submittedPlan).toEqual(original)
  } finally {
    await reviewer.close()
  }
})

test('a narrow dark editor retains a stale selection without overwriting a newer mapping', async ({
  page,
}, info) => {
  const item = await setup(page, '窄屏分工校验', [...standards, 'LongCriterionName'.repeat(120)])
  await item.act(save('门店权限校验', [0, 1]))
  await item.login(page, 'PRODUCT')
  const { click, dialog, submit } = desk(page)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 720 })
  await click('编辑 T-1')
  await dialog.locator('.cm-pick summary').click()
  await dialog.locator('[name=criterionIndices]').first().uncheck()
  await expect(dialog.locator('.cm-choice').first()).toContainText('更改后无关联')
  await fit(page, '.cm-pick')
  await page.screenshot({ path: info.outputPath('cm-phone-edit.png') })
  await item.act(save('新关联', [2], 'T-1'))
  await click('保存任务')
  await expect(dialog).toContainText('内容已更新')
  await expect(dialog.locator('[name=criterionIndices]').nth(1)).toBeChecked()
  expect((await item.read()).tasks[0]?.criterionIndices).toEqual([2])
  await page.reload()
  await click('编辑 T-1')
  await dialog.locator('.cm-pick summary').click()
  await dialog.locator('[name=criterionIndices]').nth(2).uncheck()
  await submit('保存任务')
  await expect(page.locator('.cm-count')).toContainText('0 / 5 已关联')
  expect((await item.read()).tasks[0]?.criterionIndices).toBeUndefined()
  await page.locator('.cm-panel summary').click()
  await expect(page.locator('.cm-empty').last()).toContainText('未关联任务')
  await fit(page)
  await page.screenshot({ path: info.outputPath('cm-phone-gaps.png') })
})

const approve = { type: 'review.decide', outcome: 'approve', reason: '独立复核通过' }
const returnReason = '导出范围跨越门店'
const originalEvidence = '原始完成凭据 · <em>提交 123</em>'
const submitCode = { type: 'review.submit', evidence: '变更 #66' }
const finish = (id: string, evidence: string) => ({
  type: 'task.move',
  taskId: id,
  status: 'done',
  evidence,
})
async function acceptanceSetup(page: Page, title: string, linked = true) {
  const item = await setup(page, title)
  const { act } = item
  await act(save('订单接口', linked ? [0, 2] : []))
  const second = save('核对响应内容', linked ? [0] : [])
  await act({ ...second, value: { ...second.value, dependencies: ['T-1'] } })
  await act(save('上线公告', []))
  await act({ type: 'review.submit' }, 'PRODUCT')
  await act(approve, 'QA')
  await act(
    { type: 'task.reassign', taskId: 'T-1', owner: 'coverage_admin', reason: '接口交接' },
    'PRODUCT',
  )
  await act(finish('T-1', originalEvidence), 'ADMIN')
  await act(finish('T-2', '核对结果 #77'))
  await act(finish('T-3', '未关联的公告完成记录'))
  await act(submitCode)
  await act(approve, 'QA')
  return item
}

test('current checks stay separate from task coverage and navigate to the actual task', async ({
  page,
}, info) => {
  const item = await acceptanceSetup(page, '验收标准逐项追溯')
  await item.login(page, 'QA', 'overview')
  const { click, check, dialog, submit, fill } = desk(page)
  const criteria = page.locator('.qa-row')
  const status = page.locator('.qa-list [role=status]')
  const first = criteria.first()
  await expect(page.locator('.cm-count')).toContainText('2 / 4 已关联')
  await expect(status).toContainText('0 / 4 已通过')
  await expect(first).toContainText('关联 2 项任务 · 已完成 2 项')
  await expect(criteria.nth(1)).toContainText('未关联任务')
  await check(1, '出现门店 7 的导出结果', 'failed')
  await check(2, '账号已停用')
  await expect(status).toContainText('1 / 4 已通过')
  await expect(first).toContainText('未通过')
  await expect(first).toContainText('已完成 2 项')
  await expect(criteria.nth(1)).toContainText('通过')
  await first.locator('.cm-toggle').focus()
  await page.keyboard.press('Enter')
  await expect(first).toContainText('姜经理 · 已完成')
  await expect(first).not.toContainText('原始完成凭据')
  await fit(page, '.qa-list')
  await page.screenshot({ path: info.outputPath('cm-acceptance.png') })
  await page.keyboard.press('Tab')
  await expect(first.getByRole('button', { name: 'T-1 · 订单接口' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('当前任务 T-1')).toBeFocused()
  await expect(page.getByLabel('当前任务 T-1')).toContainText('原始完成凭据')
  await expect(page.getByLabel('当前任务 T-1')).toContainText('标准 1、3')
  await click('逐条验收')
  await expect(page).toHaveURL(item.url + 'overview')
  await click('记录验收')
  await expect(dialog.locator('option[value=approve]')).toBeDisabled()
  await expect(dialog.locator('.rw-pick').first()).toContainText('标准 1、3')
  await expect(dialog.locator('input[name=reopened]:checked')).toHaveCount(0)
  await dialog.locator('input[name=reopened]').first().check()
  await expect(dialog).toContainText('直接选择 1 项 · 下游 1 项')
  await fill('reason', returnReason)
  await submit('确认退回')
  const active = page.locator('.rw-current')
  await expect(active).toContainText(returnReason)
  await page.goto(item.url + 'overview')
  await expect(page.locator('ol.criteria .cm-links')).toHaveCount(2)
  const group = page.locator('ol.criteria .cm-links').first()
  await group.locator('.cm-toggle').click()
  await expect(group).toContainText('等待前置')
  await expect(group).toContainText('陈舟')
  await fit(page, 'ol.criteria')
  await group.getByRole('button', { name: 'T-2 · 核对响应内容' }).click()
  await expect(page.getByLabel('当前任务 T-2')).toBeFocused()
  await expect(page.getByLabel('当前任务 T-2')).toContainText('等待前置')
  const itemState = await item.read()
  expect(itemState.tasks.map((t) => t.criterionIndices)).toEqual([[0, 2], [0], undefined])
  expect(itemState.decisions.at(-1)?.acceptance?.linkedTasks?.map((t) => t.id)).toEqual([
    'T-1',
    'T-2',
  ])
})

test('a read-only member can verify a recorded completion after reassignment and retesting on a dark phone', async ({
  page,
}, info) => {
  const item = await acceptanceSetup(page, '保留验收时的分工')
  const { act } = item
  const version = (await item.read()).submittedRevision
  await act(
    { type: 'review.check', criterion: 0, verdict: 'failed', evidence: '原测试范围异常' },
    'QA',
  )
  await act(
    { type: 'review.decide', outcome: 'return', reopened: ['T-1'], reason: returnReason },
    'QA',
  )
  await act(
    { type: 'task.reassign', taskId: 'T-1', owner: 'coverage_dev', reason: '转给开发' },
    'PRODUCT',
  )
  await act(finish('T-1', '新完成记录'))
  await act(finish('T-2', '更新后核对通过'))
  await act(submitCode)
  await act(approve, 'QA')
  for (let i = 0; i < standards.length; i++)
    await act(
      { type: 'review.check', criterion: i, verdict: 'passed', evidence: '复测通过 ' + i },
      'QA',
    )
  await act(approve, 'QA')
  const latest = (await item.read()).submittedRevision
  const reads: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/acceptance/')) reads.push(req.url())
  })
  await item.login(page, 'VIEWER', 'design')
  const { click, button } = desk(page)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 720 })
  const previous = page
    .locator('.foldout')
    .filter({ hasText: '验收明细 · 送审版本 ' + version + ' ·' })
  const current = page
    .locator('.foldout')
    .filter({ hasText: '验收明细 · 送审版本 ' + latest + ' ·' })
  await expect(previous).toHaveCount(1)
  await previous.locator('summary').first().click()
  await expect(previous.locator('.cm-count')).toContainText('验收时覆盖')
  await expect(previous.locator('.qa-list [role=status]')).toContainText('0 / 4 已通过')
  const row = previous.locator('.qa-row').first()
  await row.locator('button.cm-toggle').click()
  await expect(row).toContainText('姜经理 · 已完成 · coverage_admin')
  await expect(row).not.toContainText('新完成记录')
  await expect(row).not.toContainText('原始完成凭据')
  await expect(row.getByRole('button', { name: 'T-1 · 订单接口' })).toHaveCount(0)
  await expect(button('记录标准 2')).toHaveCount(0)
  await expect(button('复测标准 1')).toHaveCount(0)
  expect(reads).toEqual([])
  const endpoint = item.path + '/acceptance/' + version + '/T-1'
  await page.route(endpoint, (route) => route.fulfill({ status: 404, body: '{}' }), { times: 1 })
  const proof = row.locator('.rw-proof').first()
  await proof.getByRole('button').focus()
  await page.keyboard.press('Space')
  await expect(proof).toContainText('原证据暂不可用')
  await page.keyboard.press('Enter')
  await expect(proof).toContainText(originalEvidence)
  await expect(proof.locator('em')).toHaveCount(0)
  await expect(proof).toContainText('验收时的完成证据')
  await expect(proof).not.toContainText('未关联的公告')
  await expect(proof).not.toContainText('原测试范围异常')
  await expect(proof).not.toContainText('新完成记录')
  expect(reads).toEqual([endpoint, endpoint])
  await row.scrollIntoViewIfNeeded()
  await fit(page, '.qa-list')
  await page.screenshot({ path: info.outputPath('cm-history-phone.png') })
  await proof.getByRole('button').click()
  await expect(proof).not.toContainText(originalEvidence)
  await row.locator('.qa-attempts summary').click()
  await expect(row.locator('.qa-attempts')).toContainText('原测试范围异常')
  await current.locator('summary').first().click()
  await expect(current.locator('.qa-list [role=status]')).toContainText('4 / 4 已通过')
  await current.locator('button.cm-toggle').first().click()
  await expect(current.locator('.cm-links li').first()).toContainText(
    '陈舟 · 已完成 · coverage_dev',
  )
  await current.locator('.rw-proof button').first().click()
  await expect(current.locator('.rw-proof').first()).toContainText('新完成记录')
  expect(reads.at(-1)).toBe(item.path + '/acceptance/' + latest + '/T-1')
})

test('a plan with no linked criteria remains eligible for independent acceptance without guessed historical links', async ({
  page,
}) => {
  const item = await acceptanceSetup(page, '不推断旧任务关联', false)
  await item.login(page, 'QA', 'overview')
  const { check, approve } = desk(page)
  await expect(page.locator('.cm-count')).toContainText('0 / 4 已关联')
  await expect(page.locator('.qa-list .cm-toggle')).toHaveCount(0)
  for (let i = 0; i < standards.length; i++) await check(i + 1, '实测通过 ' + i)
  await approve('记录验收', '所有标准已经实测通过')
  expect((await item.read()).stage).toBe('release')
  await page.goto(item.url + 'design')
  const history = page.locator('.foldout').filter({ hasText: '验收明细' })
  await history.locator('summary').first().click()
  await expect(history).toContainText('本轮验收未记录关联任务')
  await expect(history).toContainText('4 / 4 已通过')
  await expect(history.locator('.cm-toggle,.rw-proof')).toHaveCount(0)
})
