import { test, expect } from '@playwright/test'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { identityPlan } from '../packages/contracts/identity-plan.ts'
import { initializeFromTemplate, fromFile } from '../apps/server/instance.ts'
import { identityReview, applyIdentity } from '../scripts/identity-setup.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
test('a private login plan is prepared locally, confirms exact callback details and applies to the operator fixture', async ({
  page,
}, info) => {
  const { click, button, dialog } = desk(page)
  const loads: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('identity-view-')) loads.push(r.url())
  })
  await page.goto('/#/VO/members')
  await expect(button('企业登录')).toBeEnabled()
  expect(loads).toEqual([])
  const outbound: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.url().includes('identity.example.org')) outbound.push(r.url())
  })
  const check = async () => {
    const results = await new AxeBuilder({ page }).include('.identity-editor').analyze()
    expect(
      results.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
    ).toEqual([])
    expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy()
  }
  await button('企业登录').focus()
  await page.keyboard.press('Enter')
  await expect(button('核对交接')).toBeDisabled()
  await expect(dialog.locator('input[type=password]')).toHaveCount(0)
  await dialog.getByLabel(/苏楠/).check()
  await dialog.getByLabel('工作台地址').fill('https://work.example.org/')
  await dialog.getByLabel('登录名称').fill('Company')
  await dialog.getByLabel('签发方地址').fill('http://bad.example.org')
  await dialog.getByLabel('客户端 ID').fill('vo-test')
  await click('核对交接')
  await expect(dialog.getByRole('alert')).toContainText('HTTPS')
  await dialog.getByLabel('签发方地址').fill('https://identity.example.org/dex')
  await check()
  await click('核对交接')
  await expect(dialog.getByText('https://work.example.org/api/oidc/callback')).toBeVisible()
  await check()
  await page.screenshot({ path: info.outputPath('sso-setup.png') })
  await page.setViewportSize({ width: 320, height: 740 })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await check()
  await expect(button('下载登录方案')).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  const file = page.waitForEvent('download')
  await click('下载登录方案')
  const result = await file
  expect(result.suggestedFilename()).toBe('VO.identity.json')
  const from = await result.path()
  const raw = readFileSync(from, 'utf8')
  const plan = identityPlan.parse(JSON.parse(raw))
  expect(plan.action).toBe('connect')
  expect(raw).not.toMatch(/"(secret|token|subject|accountsKey|roles|key)"|苏楠|member0/)
  expect(outbound).toEqual([])
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    'identity.example.org',
  )
  const root = mkdtempSync(join(tmpdir(), 'vibeone-enterprise-ui-'))
  try {
    const dir = join(root, 'instance')
    const paths = initializeFromTemplate(dir, {
      format: 'io.vibeone.setup.v1',
      project: 'VO',
      name: 'test',
      members: [
        { id: 'member0', name: 'Manager', role: 'admin' },
        { id: 'member3', name: 'Review', role: 'reviewer' },
      ],
      separateReviews: true,
      requirePrototype: true,
      services: { intake: false, runner: false, alerts: false, metrics: false },
    })
    const subjects = join(root, 'subjects'),
      clientSecret = join(root, 'secret')
    writeFileSync(subjects, 'member3=subject-private', { mode: 0o600 })
    writeFileSync(clientSecret, 'only-on-host', { mode: 0o600 })
    const files = { from, subjects, clientSecret }
    const review = identityReview(dir, files)
    applyIdentity(dir, files, review.approval)
    const active = fromFile(paths.config, paths.secrets)
    expect(active.users.find((u) => u.id === 'member3')?.subject).toBe('subject-private')
    expect(active.secret(active.oidc!.secret)).toBe('only-on-host')
  } finally {
    rmSync(root, { force: true, recursive: true })
    await result.delete()
  }
  await click('返回修改')
  await dialog.getByRole('combobox', { name: '操作', exact: true }).selectOption('rotate')
  await click('核对交接')
  await expect(button('下载登录方案')).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(button('企业登录')).toBeFocused()
})
test('a project viewer neither sees identity settings nor downloads their module', async ({
  page,
}) => {
  const hits: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('identity-view-') || r.url().includes('WATCH/members')) hits.push(r.url())
  })
  const { click, button } = desk(page)
  await page.goto(privateUrl + '/#/WATCH/members')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WATCH_VIEWER'))
  await click('登录')
  await expect(page.getByText('仅管理员可以管理项目成员。')).toBeVisible()
  await expect(button('企业登录')).toHaveCount(0)
  expect(hits).toEqual([])
})
