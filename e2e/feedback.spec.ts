import { test, expect } from '@playwright/test'
import { createHmac, randomUUID } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { sampleBrief, testKey } from '../tests/fixtures.ts'

test('a signed issue receives one reviewed message after a lost receipt is reconciled', async ({
  page,
  request,
}, info) => {
  const payload = JSON.stringify({
    action: 'opened',
    repository: { full_name: 'Example/Desk' },
    issue: {
      id: 55,
      number: 12,
      title: 'Internal source',
      body: 'Private detail',
      user: { login: 'work' },
    },
  })
  const received = await request.post(privateUrl + '/api/hooks/DIRECTORY/github', {
    data: payload,
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'issues',
      'x-hub-signature-256':
        'sha256=' + createHmac('sha256', testKey('DESK_INGRESS')).update(payload).digest('hex'),
    },
  })
  expect(received.status()).toBe(200)
  const { id: source } = await received.json()
  const created = await request.post(privateUrl + '/api/projects/DIRECTORY/commands', {
    headers: {
      authorization: 'Bearer ' + testKey('USER_DIRECTORY_ADMIN'),
      'idempotency-key': randomUUID(),
    },
    data: {
      type: 'requirement.create',
      items: [source],
      value: { ...sampleBrief, owner: 'directory_admin' },
    },
  })
  expect(created.status()).toBe(200)
  const { id } = await created.json()
  const { button, click, dialog } = desk(page)
  await page.goto(privateUrl + '/#/DIRECTORY/work/' + id + '/overview')
  await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_DIRECTORY_ADMIN'))
  await click('登录')
  await click('业务反馈')
  const consent = dialog.getByLabel('我已确认接收方和对外全文')
  await expect(button('确认发送')).toBeDisabled()
  await expect(dialog.locator('.feedback-preview')).toContainText(id)
  await expect(dialog).not.toContainText('Private detail')
  await consent.check()
  await dialog.getByLabel('反馈内容').selectOption('scenario')
  await expect(consent).not.toBeChecked()
  await consent.check()
  expect(
    (await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations.map((v) => v.id),
  ).toEqual([])
  await page.setViewportSize({ width: 320, height: 720 })
  await click('确认发送')
  await expect(button('核对结果')).toBeVisible()
  await expect(button('重新发送')).toHaveCount(0)
  await click('核对结果')
  await page.screenshot({ path: info.outputPath('business-check.png') })
  await dialog.getByLabel('核对结果').selectOption('missing')
  await dialog.getByLabel('核对凭证编号').fill('lookup-1')
  await dialog.getByLabel('我已核对原渠道的记录').check()
  await click('保存核对')
  await expect(button('重新发送')).toBeDisabled()
  await consent.check()
  await click('重新发送')
  await expect(dialog.locator('.feedback-receipt')).toHaveCount(2)
  await expect(dialog.locator('.feedback-history')).toContainText('5552')
  await expect(dialog.locator('.feedback-history')).toContainText('lookup-1')
  await expect(button('重新发送')).toHaveCount(0)
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await page.screenshot({ path: info.outputPath('business-post.png') })
  await click('完成')
  await expect(button('业务反馈')).toBeFocused()
  await page.reload()
  await click('业务反馈')
  await expect(dialog.locator('.feedback-history')).toContainText('5552')
  await dialog.getByLabel('反馈内容').selectOption('scenario')
  await expect(button('确认发送')).toHaveCount(0)
})
test('older unverified sources disclose the need for a new authorized intake instead of allowing an arbitrary address', async ({
  page,
}) => {
  const { click, dialog } = desk(page)
  await page.goto('/#/VO/work')
  await click('切换主题')
  await page.goto('/#/VO/work/VO-128/overview')
  await click('业务反馈')
  await expect(dialog).toContainText('暂无可回告')
  await expect(dialog.locator('input')).toHaveCount(0)
})
