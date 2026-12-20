import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test, expect, type Page, type APIRequestContext } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

const project = privateUrl + '/#/JIRACHECK/'
const command =
  'npm run --silent jira:check -- --dir "$INSTANCE" --project JIRACHECK --sample "$EVENT"'
async function enter(page: Page, role: string) {
  const { click } = desk(page)
  await page.goto(project + 'integrations')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_JIRA_CHECK_' + role))
  await click('登录')
  await expect(
    page.locator('.integration .wide-row').filter({ hasText: 'Jira Cloud' }),
  ).toContainText('项目 SHOP')
}
async function fit(page: Page, selector: string) {
  const report = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(report.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  const overflow = await page
    .locator(
      'main,.dialog,.form-fields,.integration,.wide-row,.jira-guide,.jira-local,.connection-caption',
    )
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
}
async function submitIssue(
  request: APIRequestContext,
  missing: boolean,
  webhookEvent = 'jira:issue_created',
) {
  const issue = JSON.parse(readFileSync('deploy/examples/jira.json', 'utf8'))
  issue.webhookEvent = webhookEvent
  if (missing) {
    delete issue.issue.fields.security
    issue.issue.fields.summary = 'PRIVATE-OMITTED'
  }
  const data = JSON.stringify(issue)
  return request.post(privateUrl + '/api/hooks/JIRACHECK/jira', {
    data,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature':
        'sha256=' +
        createHmac('sha256', testKey('JIRA_CHECK_SIGNATURE')).update(data).digest('hex'),
    },
  })
}

test('the configured Jira project provides local-only upgrade guidance and checks the binding before staging', async ({
  page,
}, info) => {
  const { button, click, dialog, fill } = desk(page)
  await enter(page, 'ADMIN')
  const unexpected: string[] = []
  page.on('request', (req) => {
    if (
      new URL(req.url()).origin !== new URL(privateUrl).origin ||
      /\/hooks\/|\/feedback|\/commands|\/runs/.test(req.url())
    )
      unexpected.push(req.url())
  })
  const section = page.locator('.wide-row').filter({ has: page.locator('.jira-guide') })
  const toggle = section.locator('summary')
  const local = section.locator('.jira-local')
  await expect(toggle).toHaveText('升级前核对收件条件')
  await expect(local).not.toBeVisible()
  for (const [width, dark] of [
    [1440, false],
    [320, true],
  ] as const) {
    if (dark) await click('切换主题')
    await page.setViewportSize({ width, height: dark ? 750 : 910 })
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(local).toBeVisible()
    await expect(local).toHaveText(command)
    await expect(section).toContainText('issue.fields.security')
    await expect(section).toContainText('HTTP 422')
    await expect(section).not.toContainText(/JIRA_CHECK_SIGNATURE|atlassian\.net|10007/)
    await expect(section.locator('input,a,textarea')).toHaveCount(0)
    await fit(page, '.jira-guide')
    await section.screenshot({ path: info.outputPath('jira-guide-' + width + '.png') })
    await page.keyboard.press('Space')
    await expect(local).not.toBeVisible()
    await expect(toggle).toBeFocused()
  }
  await page.goto(project + 'connections/jira')
  const row = page.locator('.connection-line').filter({ hasText: 'Jira Cloud' })
  await row.getByRole('button', { name: '替换' }).click()
  await expect(dialog).toContainText('明确无安全级别')
  await expect(dialog).toContainText('npm run jira:check')
  await expect(dialog).toContainText('https://站点名.atlassian.net')
  await expect(dialog).not.toContainText('回环地址')
  await expect(dialog.locator('[name*=secret],[name*=token],input[type=file]')).toHaveCount(0)
  const feedback = dialog.getByRole('checkbox', { name: '允许人工回告业务方' })
  await expect(feedback).not.toBeChecked()
  await fill('site', 'http://127.0.0.1:9090')
  await fill('projectId', '0')
  await fill('projectKey', 'shop')
  await fill('label', 'bad label')
  const alert = dialog.getByRole('alert')
  for (const [name, match, value] of [
    ['site', 'Jira Cloud 站点地址', 'https://example.atlassian.net'],
    ['projectId', '正整数', '10007'],
    ['projectKey', '项目键须', 'SHOP'],
    ['label', '入站标签须', 'delivery'],
  ] as const) {
    await click('加入方案')
    await expect(alert).toContainText(match)
    await expect(alert).toBeFocused()
    await expect(feedback).not.toBeChecked()
    if (name === 'site') {
      await expect(dialog.locator('[name=projectKey]')).toHaveValue('shop')
      await fit(page, '[role=dialog]')
      await dialog.screenshot({ path: info.outputPath('jira-failure-320.png') })
    }
    await fill(name, value)
  }
  await click('加入方案')
  await expect(button('核对方案 1')).toBeEnabled()
  expect(unexpected).toEqual([])
})

test('an observer can verify the accepted original without an administrator command or excluded events', async ({
  page,
  request,
}) => {
  const missing = await submitIssue(request, true)
  expect(missing.status()).toBe(422)
  const explanation = await missing.json()
  expect(explanation.code).toBe('jira_security_missing')
  expect(explanation.message).not.toContain('PRIVATE')
  expect(await (await submitIssue(request, true, 'comment_created')).json()).toEqual({
    ignored: true,
  })
  for (const duplicate of [false, true]) {
    const original = await submitIssue(request, false)
    expect(original.status()).toBe(200)
    expect((await original.json()).duplicate).toBe(duplicate)
  }
  await enter(page, 'VIEWER')
  await expect(page.locator('.jira-guide')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText('jira:check')
  await page.goto(project + 'inbox')
  await page.getByRole('combobox', { name: '收件来源' }).selectOption('jira')
  const row = page.locator('.intake').filter({ hasText: 'SHOP-217' })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('导出记录需要显示任务提交人')
  await expect(page.locator('main')).not.toContainText('PRIVATE-OMITTED')
})
