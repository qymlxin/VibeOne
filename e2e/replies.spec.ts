import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFile } from 'node:fs/promises'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { createHmac, randomUUID } from 'node:crypto'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'

const base = privateUrl + '/api/projects/REPLY/'
const actor = { id: 81, type: 'User', login: 'chen-biz' }
const issue = {
  id: 301,
  number: 418,
  title: '导出门店退款明细',
  body: '门店按月对账。',
  user: actor,
}
const question = '跨月退款算在哪个月？'
const reply = '按实际退款完成时间。 <script>untrusted</script>'

async function inbound(request: APIRequestContext, id?: number, body = reply) {
  const event = id ? 'issue_comment' : 'issues'
  const data = JSON.stringify(
    {
      action: id ? 'created' : 'opened',
      repository: { id: 408, full_name: 'shop/orders' },
      issue,
      sender: actor,
      comment: id
        ? {
            id,
            user: actor,
            body,
            issue_url: 'https://api.github.com/repos/shop/orders/issues/418',
            performed_via_github_app: null,
            created_at: '2026-12-18T08:18:14Z',
          }
        : undefined,
    },
    null,
    2,
  )
  const response = await request.post(privateUrl + '/api/hooks/REPLY/github', {
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-github-delivery': randomUUID(),
      'x-hub-signature-256':
        'sha256=' + createHmac('sha256', testKey('REPLY_HOOK')).update(data).digest('hex'),
    },
    data,
  })
  expect(response.status()).toBe(200)
  const result = await response.json()
  expect(result.duplicate).toBe(false)
  return String(result.id)
}
async function enter(page: Page, role: string) {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/REPLY/inbox')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_REPLY_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
}
async function fit(page: Page, selector = '[role=dialog]') {
  const overflow = await page
    .locator(
      'main,.content,.heading,.ti-tools,.rp-root,.dialog,.rp-list,.reply-evidence,.rp-context,.rp-actions,.origin-field',
    )
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('a signed issue reply stays inert through triage, a raced answer, a lost receipt and a separate follow-up', async ({
  page,
  request,
}, info) => {
  await inbound(request)
  const evidence = await inbound(request, 5101)
  const { dialog, click, button, fill, choose, submit } = desk(page)
  const bad: string[] = []
  page.on('request', (req) => {
    if (!req.url().startsWith(privateUrl + '/') || /feedback|\/draft|\/hook|\/runs/.test(req.url()))
      bad.push(req.url())
    if (req.method() === 'POST' && (req.postData() ?? '').includes('untrusted'))
      bad.push('raw copy')
  })
  await enter(page, 'PRODUCT')
  const open = page.locator('.replies-button')
  await expect(open).toContainText('1')
  const rows = dialog.locator('.rp-list button')
  await fit(page, '.ti-tools')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(1)
  await fit(page)
  await rows.first().focus()
  await page.keyboard.press('Enter')
  await expect(button('返回列表')).toBeFocused()
  await expect(dialog).toContainText('请先在收件箱关联原消息')
  await expect(dialog.locator('.reply-evidence p')).toHaveText(reply)
  await expect(dialog.locator('script')).toHaveCount(0)
  await expect(dialog.locator('.reply-evidence a')).toHaveAttribute(
    'href',
    'https://github.com/shop/orders/issues/418#issuecomment-5101',
  )
  await expect(dialog.locator('textarea')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()

  await page.getByLabel('选择 chen-biz 的消息').check()
  await click('创建需求')
  await expect(dialog.locator('[name=description]')).not.toHaveValue(/untrusted/)
  await fill('criteria', '跨月退款按照财务口径统计')
  await dialog.getByText('新增澄清问题', { exact: false }).click()
  await fill('questions', question)
  await submit('创建需求')
  await expect(page.locator('.source')).toContainText('shop/orders #418')
  await click('业务回复')
  await expect(dialog).toContainText('业务回复 · REPLY-1')
  await rows.first().click()
  await choose('question', 'Q-1')
  await expect(dialog.locator('.rp-question')).toHaveText(question)
  const note = dialog.getByLabel('业务结论或排除原因')
  await expect(note).toHaveValue('')
  const decision = '按退款完成时间统计。'
  await note.fill(decision)
  await click('忽略回复')
  await expect(dialog.getByLabel('忽略原因')).toBeFocused()
  await click('取消忽略')
  await expect(note).toHaveValue(decision)
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('answer.png') })
  const concurrent = await request.post(base + 'commands', {
    data: {
      type: 'requirement.update',
      id: 'REPLY-1',
      version: 1,
      value: {
        title: issue.title,
        description: '调整需求说明',
        owner: 'reply_product',
        priority: 1,
        criteria: ['按财务口径统计'],
      },
    },
    headers: {
      authorization: 'Bearer ' + testKey('USER_REPLY_ADMIN'),
      'idempotency-key': randomUUID(),
    },
  })
  expect(concurrent.status()).toBe(200)
  await click('记录澄清结论')
  await expect(dialog.getByRole('alert')).toContainText('内容已更新')
  await expect(note).toHaveValue(decision)
  await click('放弃编辑并刷新')
  await rows.first().click()
  await choose('question', 'Q-1')
  await note.fill(decision)
  const attempts: string[] = []
  await page.route(base + 'commands', async (route) => {
    if (route.request().postDataJSON().type !== 'requirement.answer') return route.continue()
    attempts.push(route.request().headers()['idempotency-key']!)
    if (attempts.length > 1) return route.continue()
    const saved = await route.fetch()
    expect(saved.status()).toBe(200)
    await route.abort('failed')
  })
  await click('记录澄清结论')
  await expect(dialog.getByRole('alert')).toContainText('连接失败')
  await expect(note).toHaveValue(decision)
  await click('记录澄清结论')
  await expect(dialog).toContainText('没有待处理的回复')
  expect(attempts).toHaveLength(2)
  expect(attempts[0]).toBe(attempts[1])
  await click('已处理')
  await expect(rows).toHaveCount(1)
  await rows.first().click()
  const reference = '业务回复 #' + evidence.slice(0, 8)
  await expect(dialog.locator('.rp-reference')).toHaveText(reference)
  await expect(dialog.locator('.rp-decision')).toContainText(decision)
  await page.keyboard.press('Escape')
  await expect(button('业务回复')).toBeFocused()
  await page.locator('.clarification-row').click()
  await expect(dialog.locator('.rp-reference')).toHaveText(reference)
  await expect(dialog).not.toContainText('untrusted')
  await page.keyboard.press('Escape')
  await click('确认需求')
  await submit('确认需求')
  await page.locator('.tabs').getByText('概览', { exact: true }).click()

  await inbound(request, 5102, '下个月支持部分退款吗？')
  await inbound(request, 5103, '刚才的回复已重复')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 800 })
  await click('业务回复')
  await expect(rows).toHaveCount(2)
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('mobile.png') })
  await rows.first().click()
  await expect(button('记录澄清结论')).toHaveCount(0)
  await click('忽略回复')
  await fill('note', '重复留言')
  await click('确认忽略')
  await expect(rows).toHaveCount(1)
  await rows.first().click()
  await expect(dialog).toContainText('原需求已确认')
  await click('新建跟进需求')
  await expect(page.locator('.toast')).toBeHidden()
  await expect(dialog.locator('.reply-evidence')).toContainText('下个月支持部分退款吗？')
  await expect(dialog.locator('[name=title]')).toHaveValue('')
  await expect(dialog.locator('[name=description]')).toHaveValue('')
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('follow.png') })
  await fill('followReason', '新增部分退款范围')
  await fill('title', '部分退款导出')
  await fill('description', '门店可查询部分退款的订单。')
  await fill('criteria', '金额与对账记录相符')
  await submit('创建跟进需求')
  await expect(page).toHaveURL(/REPLY-2/)
  await expect(page.locator('main')).toContainText('新增部分退款范围')
  await page.goto(privateUrl + '/#/REPLY/inbox')
  await expect(open).toBeVisible()
  await fit(page, '.ti-tools')
  await page.screenshot({ path: info.outputPath('inbox-mobile.png') })
  await open.click()
  await click('已处理')
  await expect(rows).toHaveCount(3)
  await rows.filter({ hasText: '下个月支持部分退款吗' }).click()
  await click('跟进需求 · REPLY-2')
  await expect(page).toHaveURL(/REPLY-2/)
  expect(bad).toEqual([])
})

test('a viewer has no reply controls or background reads', async ({ page }) => {
  const calls: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('source-replies')) calls.push(req.url())
  })
  await enter(page, 'VIEWER')
  await expect(page.locator('.replies-button')).toHaveCount(0)
  expect(calls).toEqual([])
})
test('an administrator can preview receive-only issue and chat scopes without posting credentials', async ({
  page,
}, info) => {
  const { dialog, click, fill, submit } = desk(page)
  await enter(page, 'ADMIN')
  await page.goto(privateUrl + '/#/REPLY/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('newreply')
  await submit('开始配置')
  await click('添加GitHub Issues')
  const toggle = dialog.getByRole('checkbox', { name: '接收业务回复' })
  const posting = dialog.getByRole('checkbox', { name: '允许人工回告业务方' })
  await expect(toggle).not.toBeChecked()
  await expect(posting).not.toBeChecked()
  await fill('repository', 'shop/orders')
  await toggle.focus()
  await page.keyboard.press('Space')
  await fill('repositoryId', '408')
  await fill('replyAuthors', '81\n83')
  await posting.check()
  await dialog.getByRole('button', { name: '加入方案' }).click()
  await expect(dialog.getByRole('alert')).toContainText('服务账号')
  await fill('replyService', '81')
  await dialog.getByRole('button', { name: '加入方案' }).click()
  await expect(dialog.getByRole('alert')).toContainText('服务账号不能作为回复人')
  await fill('replyService', '82')
  await posting.uncheck()
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('settings-github.png') })
  await submit('加入方案')
  await click('添加飞书')
  await fill('appId', 'cli_test')
  await fill('conversations', 'oc_one\noc_two')
  await toggle.check()
  await fill('replyConversations', 'oc_missing')
  await dialog.getByRole('button', { name: '加入方案' }).click()
  await expect(dialog.getByRole('alert')).toContainText('收件白名单')
  await fill('replyConversations', 'oc_one')
  await page.setViewportSize({ width: 320, height: 800 })
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('settings-feishu.png') })
  await submit('加入方案')
  await click('核对方案 2')
  await page.getByLabel('我已核对变更范围与目标').check()
  const pending = page.waitForEvent('download')
  await click('下载接入方案')
  const file = await pending
  const plan = normalizePlan(JSON.parse(await readFile(await file.path(), 'utf8')))
  await file.delete()
  expect(plan.project).toBe('NEWREPLY')
  expect(plan.changes[0]?.values).toMatchObject({
    receiveReplies: 'yes',
    feedback: 'no',
    repositoryId: '408',
    replyService: '82',
  })
  expect(plan.changes[1]?.values).toMatchObject({
    receiveReplies: 'yes',
    feedback: 'no',
    replyConversations: 'oc_one',
  })
})
