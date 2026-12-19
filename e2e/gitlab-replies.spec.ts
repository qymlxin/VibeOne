import { readFile } from 'node:fs/promises'
import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { testKey } from '../tests/fixtures.ts'
import { labEvents, labLink, signedLab } from '../tests/gitlab-replies-fixture.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const marker = '退款按结算月份统计。<script>untrusted</script>'
async function deliver(request: APIRequestContext, body: unknown, event = 'Note Hook') {
  const { headers, payload } = signedLab(body, event)
  const response = await request.post(privateUrl + '/api/hooks/GLREPLY/gitlab', {
    headers: { ...headers, 'content-type': 'application/json' },
    data: payload,
  })
  expect(response.status()).toBe(200)
  return response.json()
}
async function login(page: Page, role: 'ADMIN' | 'PRODUCT' | 'VIEWER') {
  const issues: string[] = []
  page.on('pageerror', (err) => issues.push(err.message))
  page.on('request', (req) => {
    if (!req.url().startsWith(privateUrl + '/') || /\/graphql|\/hooks/.test(req.url()))
      issues.push(req.url())
    if (
      req.method() === 'POST' &&
      (/\/feedback|\/draft|\/runs/.test(req.url()) || (req.postData() ?? '').includes('untrusted'))
    )
      issues.push('External text submission')
  })
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/GLREPLY/inbox')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_GLREPLY_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
  return issues
}
async function fit(page: Page) {
  const overflow = await page
    .locator(
      'main,.dialog,.form-fields,.rp-root,.rp-list,.reply-evidence,.rp-actions,.connection-line',
    )
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
  const result = await new AxeBuilder({ page })
    .include('[role=dialog]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('a signed GitLab comment remains inert until a product decision in the linked requirement', async ({
  page,
  request,
}, info) => {
  const now = Date.now()
  const { original, note } = labEvents(now)
  original.object_attributes.title = '核对退款月份'
  original.object_attributes.description = '门店要在导出时核对跨月退款。'
  note.object_attributes.id = now
  note.object_attributes.url = labLink.projectUrl + '/-/issues/28#note_' + now
  note.object_attributes.note = marker
  expect(await deliver(request, note)).toEqual({ ignored: true })
  expect((await deliver(request, original, 'Issue Hook')).duplicate).toBe(false)
  expect(
    await deliver(request, {
      ...note,
      object_attributes: { ...note.object_attributes, internal: true },
    }),
  ).toEqual({ ignored: true })
  const response = await deliver(request, note)
  expect(response.duplicate).toBe(false)
  expect(await deliver(request, note)).toEqual({ id: response.id, duplicate: true })
  const issues = await login(page, 'PRODUCT')
  const { dialog, click, button, fill, choose, submit } = desk(page)
  const open = page.locator('.replies-button')
  await expect(open).toContainText('1')
  await open.focus()
  await page.keyboard.press('Enter')
  const rows = dialog.locator('.rp-list button')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('GitLab')
  await fit(page)
  await rows.focus()
  await page.keyboard.press('Enter')
  await expect(button('返回列表')).toBeFocused()
  await expect(dialog.locator('.reply-evidence p')).toHaveText(marker)
  await expect(dialog.locator('script')).toHaveCount(0)
  await expect(dialog.locator('.reply-evidence a')).toHaveAttribute(
    'href',
    note.object_attributes.url,
  )
  await expect(dialog.locator('.reply-evidence a')).toHaveAttribute('rel', 'noreferrer')
  await expect(dialog).toContainText('请先在收件箱关联原消息')
  await expect(dialog).not.toContainText(/redacted@|LAB_SIGN|LAB_VERIFY|test-only/)
  await dialog.screenshot({ path: info.outputPath('gitlab-reply.png') })
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await page.getByLabel('选择 ops 的消息').check()
  await click('创建需求')
  await expect(dialog.locator('[name=description]')).not.toHaveValue(/untrusted/)
  await fill('criteria', '月份按财务确认的规则导出')
  await dialog.getByText('新增澄清问题', { exact: false }).click()
  await fill('questions', '退款按申请月还是结算月统计？')
  await submit('创建需求')
  await expect(page.locator('.source')).toContainText('orders #28')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 840 })
  await click('业务回复')
  await expect(dialog).toContainText('业务回复 · GLREPLY-1')
  await rows.click()
  await expect(dialog).toContainText('GitLab · orders #28')
  await choose('question', 'Q-1')
  const answer = dialog.getByLabel('业务结论或排除原因')
  await expect(answer).toHaveValue('')
  const conclusion = '按实际结算日期归入当月。'
  await answer.fill(conclusion)
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('gitlab-evidence.png') })
  await click('记录澄清结论')
  await expect(dialog).toContainText('没有待处理的回复')
  await click('已处理')
  await rows.click()
  await expect(dialog.locator('.rp-decision')).toContainText(conclusion)
  const reference = '业务回复 #' + response.id.slice(0, 8)
  await expect(dialog.locator('.rp-reference')).toHaveText(reference)
  await page.keyboard.press('Escape')
  await page.locator('.clarification-row').click()
  await expect(dialog.locator('.rp-reference')).toHaveText(reference)
  await expect(dialog).not.toContainText('untrusted')
  expect(issues).toEqual([])
})

test('a GitLab project viewer has no access to the reply queue', async ({ page }) => {
  const issues = await login(page, 'VIEWER')
  await expect(page.locator('.replies-button')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('untrusted')
  expect(issues).toEqual([])
})

test('the GitLab editor requires separate identities and re-confirms the approved audience after edits', async ({
  page,
}, info) => {
  const issues = await login(page, 'ADMIN')
  const { dialog, click, button, fill, submit } = desk(page)
  await page.goto(privateUrl + '/#/GLREPLY/connections/gitlab')
  const row = page.locator('.connection-line').filter({ hasText: 'GitLab Issues' })
  await expect(row).toContainText('已接入')
  await row.getByRole('button', { name: '替换' }).click()
  await expect(dialog).toContainText('完整替换')
  const verify = dialog.getByRole('checkbox', { name: '接收业务回复' })
  const approval = dialog.getByRole('checkbox', { name: '已确认项目全体成员' })
  const feedback = dialog.getByRole('checkbox', { name: '允许人工回告业务方' })
  const service = dialog.locator('[name=replyService]')
  await expect(verify).not.toBeChecked()
  await expect(approval).toHaveCount(0)
  await expect(dialog.locator('[name=projectUrl]')).toHaveValue('')
  await expect(dialog.locator('[name*=secret],[name*=token]')).toHaveCount(0)
  await fill('projectId', '42')
  await fill('projectUrl', labLink.projectUrl)
  await verify.focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(dialog.locator('[name=replyReader]')).toBeFocused()
  await expect(service).toHaveCount(0)
  await fill('replyReader', '61')
  await fill('replyAuthors', '61\n71')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('不同账号')
  await fill('replyAuthors', '71\n72')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('全体成员')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await approval.check()
  await feedback.check()
  await expect(approval).not.toBeChecked()
  await expect(service).toHaveAttribute('required', '')
  await fill('replyService', '81')
  await approval.check()
  await fill('replyAuthors', '71\n73')
  await expect(approval).not.toBeChecked()
  await page.setViewportSize({ width: 320, height: 845 })
  await approval.focus()
  await page.keyboard.press('Space')
  await expect(approval).toBeChecked()
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('gitlab-setup.png') })
  await submit('加入方案')
  await click('核对方案 1')
  const review = page.locator('.connection-review')
  await expect(review).toContainText('VO_GLREPLY_GITLAB_VERIFY_')
  await expect(review).toContainText('VO_GLREPLY_GITLAB_COMMENT_')
  await expect(button('下载接入方案')).toBeDisabled()
  await page.getByLabel('我已核对变更范围与目标').check()
  const download = page.waitForEvent('download')
  await click('下载接入方案')
  const file = await download
  const raw = await readFile(await file.path(), 'utf8')
  await file.delete()
  expect(raw).not.toMatch(/secret|token|LAB_SIGN|LAB_VERIFY|test-only/)
  expect(normalizePlan(JSON.parse(raw)).changes).toEqual([
    {
      action: 'replace',
      key: 'gitlab',
      kind: 'gitlab',
      values: {
        projectId: '42',
        projectUrl: labLink.projectUrl,
        feedback: 'yes',
        receiveReplies: 'yes',
        replyReader: '61',
        replyAuthors: '71\n73',
        replyService: '81',
        replyAudience: 'yes',
      },
    },
  ])
  expect(issues).toEqual([])
})
