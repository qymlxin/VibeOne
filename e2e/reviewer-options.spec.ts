import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { sampleBrief, sampleDesign, planTasks, testKey } from '../tests/fixtures.ts'
import type { Requirement } from '../packages/contracts/model.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const key = (role: string, project = 'SIGN') => testKey('USER_' + project + '_' + role)
const api = (project = 'SIGN') => privateUrl + '/api/projects/' + project + '/'
const root = (project = 'SIGN') => privateUrl + '/#/' + project + '/'

async function post(
  page: Page,
  payload: object,
  credential: string,
  path = 'commands',
  project = 'SIGN',
) {
  const r = await page.request.post(api(project) + path, {
    data: payload,
    headers: { authorization: 'Bearer ' + credential, 'Idempotency-Key': randomUUID() },
  })
  expect(r.status(), await r.text()).toBe(200)
  return r.json()
}
async function setup(page: Page, title: string, project = 'SIGN') {
  const admin = key('ADMIN', project)
  const owner = project === 'SIGN' ? 'sign_product' : 'roster_admin'
  const dev = project === 'SIGN' ? 'sign_dev' : 'roster_admin'
  const created = await post(
    page,
    {
      type: 'requirement.create',
      items: [],
      value: { ...sampleBrief, title, owner },
    },
    admin,
    'commands',
    project,
  )
  const id = String(created.id)
  async function read(): Promise<Requirement> {
    const r = await page.request.get(api(project) + 'requirements/' + id, {
      headers: { authorization: 'Bearer ' + admin },
    })
    expect(r.status(), await r.text()).toBe(200)
    return (await r.json()).item
  }
  async function act(payload: object, role = 'ADMIN') {
    const { version } = await read()
    return post(page, { id, version, ...payload }, key(role, project), 'commands', project)
  }
  await act({ type: 'requirement.confirm' })
  await act({ type: 'design.save', value: sampleDesign }, project === 'SIGN' ? 'DEV' : 'ADMIN')
  await act({ type: 'task.import', items: planTasks, owner: dev })
  const url = root(project) + 'work/' + id + '/design'
  const login = async (browser: Page, token = admin) => {
    const { click } = desk(browser)
    await browser.goto(url)
    await browser.locator('.access form').waitFor()
    if (!(await browser.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
    await browser.getByLabel('访问密钥').fill(token)
    await click('登录')
    await expect(browser.locator('main h1')).toHaveText(title)
  }
  return { id, act, read, url, login }
}
async function fit(page: Page, selector = '.rv-panel') {
  const overflow = await page
    .locator(
      'main,.content,.dialog,.form-fields,.rv-panel,.rv-copy,.rv-panel summary,.rv-guide,.rv-person,.rv-pages,.rv-roster,.actions',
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

test('the only reviewer sees a safe alternative before design submission and can then sign independently', async ({
  page,
}, info) => {
  const { button, click, dialog, fill, submit } = desk(page)
  const item = await setup(page, '导出记录使用独立审批')
  await item.login(page)
  await expect(page.locator('.rv-panel')).toHaveCount(0)
  await button('提交方案').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('方案评审 · 预计无人可签署')
  await expect(dialog).toContainText(
    '可请 姜经理（sign_product）送审，届时 林知夏（sign_admin）有资格签署',
  )
  await expect(dialog.getByRole('button', { name: '查看成员与权限' })).toHaveCount(0)
  await expect(button('提交方案评审')).toBeEnabled()
  await dialog.locator('.rv-panel summary').focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.rv-person')).toContainText('送审人 · 回避')
  await fit(page, '.dialog')
  await page.screenshot({ path: info.outputPath('ra-delegate.png') })
  await page.keyboard.press('Escape')
  await expect(button('提交方案')).toBeFocused()
  expect((await item.read()).stage).toBe('design')
  await item.act({ type: 'review.submit' }, 'PRODUCT')
  await page.reload()
  await expect(page.locator('.rv-panel')).toContainText('方案评审 · 可签署 1 人')
  await expect(page.locator('.rv-panel')).toContainText('林知夏')
  await click('评审方案')
  await fill('reason', '由独立人员复核通过')
  await submit('确认通过')
  await expect(page.locator('.rv-panel')).toHaveCount(0)
  expect((await item.read()).stage).toBe('development')
})

test('a large standard roster supports duplicate names, keyboard paging, search and stale submissions', async ({
  page,
}, info) => {
  const { button, click, dialog, submit } = desk(page)
  const item = await setup(page, '项目全体评审规则', 'ROSTER')
  await item.login(page)
  await click('提交方案')
  const header = page.locator('.rv-panel summary')
  await expect(header).toContainText('预计可签署 10 人')
  await expect(header).toContainText('齐明（roster_qa0）、齐明（roster_qa1）')
  await header.focus()
  await page.keyboard.press('Space')
  await expect(dialog.locator('.rv-person')).toHaveCount(8)
  await expect(dialog).toContainText('未启用独立评审')
  const search = dialog.getByLabel('搜索评审人')
  await search.fill('ROSTER_QA8')
  await search.press('Enter')
  await expect(dialog.locator('.rv-person')).toHaveCount(1)
  await expect(dialog.locator('.rv-person')).toContainText('评审人 8')
  await search.fill('')
  await button('下一页评审人').focus()
  await page.keyboard.press('Enter')
  await expect(button('下一页评审人')).toBeFocused()
  await expect(dialog.locator('.rv-person')).toHaveCount(2)
  expect((await item.read()).stage).toBe('design')
  await fit(page, '.dialog')
  await page.screenshot({ path: info.outputPath('ra-roster.png') })
  await item.act({ type: 'design.save', value: { ...sampleDesign, risks: '数据导出限制已更新' } })
  await expect(dialog).toContainText('需求已更新，请关闭窗口并重新核对送审信息。', {
    timeout: 15000,
  })
  await expect(dialog.locator('.rv-person')).toHaveCount(0)
  await click('取消')
  await click('提交方案')
  await expect(dialog).toContainText('v2')
  await submit('提交方案评审')
  await expect(header).toContainText('方案评审 · 可签署 10 人')
  await expect(header).not.toContainText('预计')
  await header.click()
  await fit(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await fit(page)
  await page.screenshot({ path: info.outputPath('ra-light-phone.png') })
  expect((await item.read()).stage).toBe('review')
})
test('an independent reviewer joins a live project and signs code and acceptance without granting the finisher access', async ({
  page,
  browser,
}, info) => {
  const { click, fill, submit, dialog } = desk(page)
  const item = await setup(page, '对账文件复核与验收')
  await item.act({ type: 'review.submit' }, 'PRODUCT')
  await item.act({ type: 'review.decide', outcome: 'approve', reason: '方案通过' })
  await item.act({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: '接口提交' })
  await item.act({ type: 'task.move', taskId: 'T-2', status: 'done', evidence: '前端提交' }, 'DEV')
  await item.login(page, key('DEV'))
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 720 })
  await click('提交代码评审')
  await expect(dialog).toContainText('代码评审 · 预计无人可签署')
  await expect(dialog).toContainText('请联系项目管理员 林知夏（sign_admin）')
  await expect(dialog).not.toContainText('可请')
  await dialog.locator('.rv-panel summary').click()
  await expect(dialog.locator('.rv-person')).toContainText('任务完成人 · 回避')
  await fill('evidence', '合并请求 812')
  await fit(page, '.dialog')
  await page.screenshot({ path: info.outputPath('ra-conflict-phone.png') })
  await submit('提交代码评审')
  await expect(page.locator('.rv-panel')).toContainText('代码评审 · 无人可签署')
  await expect(page.locator('.rv-panel')).not.toContainText('仍可送审')
  await fit(page)
  const observer = await browser.newPage()
  const admin = await browser.newPage()
  const session = await browser.newContext({ locale: 'zh-CN' })
  const reviewer = await session.newPage()
  try {
    await item.login(observer, key('VIEWER'))
    await expect(observer.locator('.rv-panel')).toContainText('请联系项目管理员')
    await expect(desk(observer).button('查看成员与权限')).toHaveCount(0)
    await expect(desk(observer).button('评审代码')).toHaveCount(0)
    await item.login(admin)
    await expect(admin.locator('.rv-panel')).toContainText('无人可签署')
    await desk(admin).click('评审代码')
    await expect(desk(admin).dialog).toContainText('本轮任务')
    await expect(desk(admin).dialog.locator('option[value="approve"]')).toBeDisabled()
    await desk(admin).click('取消')
    await desk(admin).click('查看成员与权限')
    await expect(admin).toHaveURL(root() + 'members')
    await expect(admin.getByRole('heading', { name: '成员与权限' })).toBeVisible()
    await expect(desk(admin).button('邀请成员')).toBeVisible()
    const invited = await post(
      page,
      { action: 'invite', name: '苏楠', roles: ['reviewer'], request: randomUUID() },
      key('ADMIN'),
      'members',
    )
    await observer.reload()
    await expect(observer.locator('.rv-panel')).toContainText('无人可签署')
    await expect(observer.locator('.rv-panel')).not.toContainText('苏楠')
    const redeemed = await page.request.post(privateUrl + '/api/invitations/redeem', {
      headers: { 'X-VibeOne': 'web', Origin: privateUrl },
      data: { code: invited.code },
    })
    expect(redeemed.status()).toBe(200)
    const token = (await redeemed.json()).token
    await observer.reload()
    await expect(observer.locator('.rv-panel')).toContainText('可签署 1 人')
    await expect(observer.locator('.rv-panel')).toContainText('苏楠')
    await expect(observer.locator('.rv-panel')).not.toContainText(token)
    await item.login(reviewer, token)
    const qa = desk(reviewer)
    await qa.approve('评审代码', '独立审查通过')
    await expect(reviewer.locator('.rv-panel')).toContainText('测试验收 · 可签署 1 人')
    await reviewer.locator('.rv-panel summary').click()
    await expect(reviewer.locator('.rv-panel')).toContainText('任务完成人 · 回避')
    await fit(reviewer)
    await reviewer.screenshot({ path: info.outputPath('ra-acceptance.png') })
    await qa.check(1, '文件可下载')
    await qa.check(2, '敏感字段已脱敏')
    await qa.approve('记录验收', '独立实测完成')
    await expect(reviewer.locator('.rv-panel')).toHaveCount(0)
    expect((await item.read()).stage).toBe('release')
    await post(page, { action: 'disable', id: invited.id, version: 2 }, key('ADMIN'), 'members')
  } finally {
    await Promise.all([observer.close(), admin.close(), session.close()])
  }
})
test('a workspace read failure hides the previous candidates until a successful check', async ({
  page,
}) => {
  const item = await setup(page, '可签署成员读取恢复')
  await item.act({ type: 'review.submit' }, 'PRODUCT')
  await item.login(page, key('VIEWER'))
  const panel = page.locator('.rv-panel')
  await expect(panel).toContainText('林知夏')
  await page.route(
    api() + 'workspace',
    (route) => route.fulfill({ status: 503, json: { message: '读取中断' } }),
    { times: 1 },
  )
  await expect(panel).toContainText('评审名单暂不可用', { timeout: 15000 })
  await expect(panel).not.toContainText('林知夏')
  await desk(page).click('重新读取名单')
  await expect(panel).toContainText('林知夏')
  await expect(panel).toContainText('可签署 1 人')
  await expect(desk(page).button('查看成员与权限')).toHaveCount(0)
})
