import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function fit(page: Page) {
  const violations = await new AxeBuilder({ page })
    .include('[role=dialog]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(violations.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  const overflow = await page
    .locator('.dialog,.form-fields,.fq-private,.fq-preview,.fq-direct,.rp-list,.rp-root')
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
}

test('a product user approves one exact Feishu prompt and manually resolves the duplicate direct reply once', async ({
  page,
}, info) => {
  const { dialog, click, button, choose } = desk(page)
  await page.goto(privateUrl + '/#/ASK/work/ASK-1/overview')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_ASK_PRODUCT'))
  await click('登录')
  await expect(button('业务反馈')).toBeVisible()
  const posts: string[] = []
  const commands: string[] = []
  const external: string[] = []
  const endpoint = privateUrl + '/api/projects/ASK/requirements/ASK-1/feedback'
  page.on('request', (req) => {
    if (new URL(req.url()).origin !== new URL(privateUrl).origin) external.push(req.url())
    if (req.method() !== 'POST') return
    if (req.url() === endpoint) posts.push(req.postData()!)
    if (req.url().endsWith('/commands')) commands.push(req.postData()!)
  })
  await page.route(
    endpoint + '/questions?**',
    (r) => r.fulfill({ status: 409, json: { message: 'try again' } }),
    { times: 1 },
  )
  const destination = dialog.getByLabel('发送到', { exact: true })
  const kind = dialog.getByLabel('反馈内容', { exact: true })
  const question = dialog.getByLabel('内部澄清题')
  const wording = dialog.getByLabel('对外问法')
  const consent = dialog.getByRole('checkbox')
  const submit = button('确认发送')
  const expected =
    '【VibeOne · ASK-1 · Q-2】按哪个时间点和时区统计？跨日或跨月的记录如何归属？请原发送人直接回复本条，群内请同时 @ 本机器人。请勿发敏感信息。'
  async function open() {
    await click('业务反馈')
    await destination.selectOption({ label: '飞书 · oc_one · om_root' })
    await kind.selectOption('ask')
  }
  async function select() {
    await expect(question).toHaveValue('')
    await expect(consent).toHaveCount(0)
    await question.selectOption('Q-2')
    await expect(wording).toHaveValue('')
    await expect(dialog.locator('.fq-private')).toContainText('内部结算')
    await wording.selectOption('time')
    await expect(dialog.locator('.feedback-preview p')).toHaveText(expected)
    await expect(dialog.locator('.fq-target bdi')).toHaveText(
      (await destination.locator('option:checked').textContent())!,
    )
    await expect(dialog.locator('.feedback-preview')).not.toContainText(/oc_|om_/)
    await expect(dialog.locator('.fq-preview')).not.toContainText(/内部|PRIVATE-ORDER/)
    await expect(consent).not.toBeChecked()
    await expect(submit).toBeDisabled()
  }
  await open()
  await expect(dialog.getByRole('alert')).toContainText('暂时无法读取澄清题')
  await expect(consent).toHaveCount(0)
  await click('重新读取问题')
  await select()
  await consent.focus()
  await page.keyboard.press('Space')
  await expect(submit).toBeEnabled()
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('prompt-light.png') })
  await wording.selectOption('access')
  await expect(consent).not.toBeChecked()
  await consent.check()
  await question.selectOption('Q-1')
  await expect(wording).toHaveValue('')
  await expect(consent).toHaveCount(0)
  await wording.selectOption('scope')
  await consent.check()
  await destination.selectOption({ label: '飞书 · oc_two · om_other' })
  await expect(kind).not.toHaveValue('ask')
  await expect(consent).not.toBeChecked()
  await kind.selectOption('ask')
  await select()
  await consent.check()
  await click('刷新记录')
  await expect(question).toHaveValue('')
  await expect(consent).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(button('业务反馈')).toBeFocused()
  expect(posts).toEqual([])
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 730 })
  await open()
  await select()
  await consent.focus()
  await page.keyboard.press('Space')
  const visible = await dialog.locator('.fq-preview').evaluate((el) => {
    const rect = el.getBoundingClientRect(),
      fields = el.closest('.form-fields')!.getBoundingClientRect()
    return rect.top >= fields.top - 1 && rect.bottom <= fields.bottom + 1
  })
  expect(visible).toBe(true)
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('prompt-dark.png') })
  expect(posts).toEqual([])
  await submit.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.feedback-receipt')).toContainText('已留存直接回复凭据')
  await expect(dialog.locator('.feedback-receipt')).toContainText('Q-2 · 时间口径')
  expect(posts).toHaveLength(1)
  const body = JSON.parse(posts[0]!)
  expect(body).toEqual({
    action: 'ask',
    source: expect.stringMatching(/^[a-f0-9]{64}$/),
    questionId: 'Q-2',
    template: 'time',
    review: expect.stringMatching(/^[a-f0-9]{64}$/),
    confirmed: true,
  })
  await question.selectOption('Q-2')
  await wording.selectOption('format')
  await expect(dialog.getByRole('status').filter({ hasText: '本题本轮' })).toContainText(
    '平台已受理',
  )
  await expect(consent).toHaveCount(0)
  await expect(submit).toHaveCount(0)
  await click('完成')
  await click('业务回复')
  const rows = dialog.locator('.rp-list button')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('直接回复 Q-2')
  await rows.first().click()
  await expect(dialog.locator('.fq-direct p')).toHaveText(expected)
  await expect(dialog.locator('.reply-evidence')).toContainText('采用退款实际完成时间')
  await expect(dialog.locator('.reply-evidence')).toContainText('@_user_1')
  await expect(dialog).not.toContainText(/oc_one|ou_customer|om_ask|cli_questions/)
  await expect(dialog.locator('[name=question]')).toHaveValue('')
  const note = dialog.getByLabel('业务结论或排除原因')
  await expect(note).toHaveValue('')
  expect(commands).toEqual([])
  await fit(page)
  await dialog.screenshot({ path: info.outputPath('response-dark.png') })
  await choose('question', 'Q-2')
  await note.fill('采用退款实际完成时间。')
  await click('记录澄清结论')
  await expect(dialog).toContainText('没有待处理的回复')
  await click('已处理')
  await expect(rows).toHaveCount(1)
  await rows.first().click()
  await expect(dialog.locator('.fq-direct')).toHaveCount(0)
  await expect(dialog.locator('.rp-decision')).toContainText('Q-2')
  expect(commands).toHaveLength(1)
  expect(JSON.parse(commands[0]!)).toMatchObject({
    type: 'requirement.answer',
    questionId: 'Q-2',
    reply: { version: 1 },
  })
  expect(posts).toHaveLength(1)
  expect(external).toEqual([])
})
