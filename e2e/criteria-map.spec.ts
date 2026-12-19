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
