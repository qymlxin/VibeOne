import { chromium, expect } from '@playwright/test'
import { createServer } from '../apps/server/server.ts'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { loadConfig } from '../apps/server/config.ts'
import { Store } from '../apps/server/store.ts'
import { sampleDesign, testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { port } from './urls.ts'

// A private in-memory instance keeps this sign-in separate from the shared browser suite.
const browser = await chromium.launch({
  channel:
    process.env.VIBEONE_BROWSER ??
    (process.platform === 'darwin' && !process.env.CI ? 'chrome' : undefined),
})
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5500)
  const longId = 'support-' + 'n'.repeat(56)
  const members = [
    { id: 'lead', name: '林青', roles: ['admin'] },
    { id: 'dev_a', name: '张伟', roles: ['developer'] },
    { id: 'dev_b', name: '张伟', roles: ['developer'] },
    { id: longId, name: '陈越', roles: ['developer'] },
    { id: 'observer', name: '陈越', roles: ['viewer'] },
    { id: 'reviewer', name: '姜齐', roles: ['reviewer'] },
    { id: 'alias', name: '张伟（dev_a）', roles: ['operator'] },
  ]
  const config = loadConfig(
    {
      users: members.map(({ id }, i) => ({ id, key: 'OWNER_TEST_' + i })),
      projects: [{ id: 'OWNERNAMES', name: '分工演练', members }],
    },
    testKey,
  )
  const origin = 'http://127.0.0.1:' + (port + 3)
  const store = new Store(':memory:')
  await context.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(origin + '/')
      ? route.continue()
      : route.abort(),
  )
  const app = await createServer({ config, store, origin, publicDir: resolve('apps/web/dist') })
  try {
    await app.listen({ host: '127.0.0.1', port: port + 3 })
    const { dialog, button, click, fill, choose, submit, approve } = desk(page)
    const owner = dialog.locator('select[name=owner]')
    const text = (id: string) => '张伟（' + id + '）'
    const fit = async () => {
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      expect(
        await dialog
          .locator('.owner-choice small')
          .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)),
      ).toBe(true)
      const neighbors = dialog.locator(
        '.field-grid select[name=priority], .field-grid select[name=role]',
      )
      if (await neighbors.count()) {
        const adjacent = await neighbors.first().boundingBox()
        const control = await owner.boundingBox()
        expect(Math.abs(adjacent!.height - control!.height)).toBeLessThan(2)
        expect(Math.abs(adjacent!.y - control!.y)).toBeLessThan(2)
      }
      const check = await new AxeBuilder({ page }).include('.owner-choice').analyze()
      expect(check.violations.map((x) => x.id)).toEqual([])
    }
    await page.goto(origin + '/#/OWNERNAMES/work')
    await page.locator('.access form').waitFor()
    if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
    await page.getByLabel('访问密钥').fill(testKey('OWNER_TEST_0'))
    await click('登录')
    await click('新建')
    await fill('title', '同名负责人核对')
    await fill('description', '按门店导出')
    await fill('criteria', '只含所选门店')
    await expect(owner).toHaveValue('lead')
    await expect(owner.locator('option').first()).toHaveText('林青')
    await expect(owner.locator('option[value=observer]')).toHaveCount(0)
    await expect(owner.locator('option[value=alias]')).toHaveText('张伟（dev_a）（alias）')
    await expect(dialog.locator('.owner-choice small')).toHaveCount(0)
    await owner.selectOption({ label: text('dev_a') })
    await expect(owner).toHaveAccessibleDescription('成员编号 · dev_a')
    await fit()
    await submit('创建需求')
    const id = await page.locator('.crumb code').innerText()
    const read = () => store.get('OWNERNAMES', 'requirement', id)
    expect(read().owner).toBe('dev_a')
    await expect(page.locator('.meta .person > span:last-child').first()).toHaveText(text('dev_a'))
    await click('编辑需求')
    await expect(owner).toHaveValue('dev_a')
    await owner.selectOption({ label: text('dev_b') })
    await submit('保存修改')
    expect(read().owner).toBe('dev_b')
    await click('确认需求')
    await submit()
    await click('编写方案')
    await fill('solution', sampleDesign.solution)
    await fill('validation', sampleDesign.validation)
    await fill('risks', sampleDesign.risks)
    await submit('保存为 v1')
    await click('拆解任务')
    await fill('title', '按门店筛选订单')
    await choose('role', 'qa')
    await owner.selectOption('reviewer')
    await choose('role', 'backend')
    await expect(owner).toHaveValue('')
    await expect(owner.locator('option').first()).toBeDisabled()
    await dialog.locator('button[type=submit].primary').click()
    await expect(owner).toBeFocused()
    expect(read().tasks).toEqual([])
    await owner.selectOption({ label: text('dev_b') })
    await submit('添加任务')
    expect(read().tasks[0]?.owner).toBe('dev_b')
    await click('切换主题')
    await page.setViewportSize({ width: 320, height: 780 })
    await click('编辑 T-1')
    await expect(owner).toHaveValue('dev_b')
    await owner.selectOption(longId)
    await expect(owner).toHaveAccessibleDescription('成员编号 · ' + longId)
    await fit()
    await owner.selectOption({ label: text('dev_a') })
    await submit('保存任务')
    expect(read().tasks[0]?.owner).toBe('dev_a')
    await click('提交方案')
    await submit('提交方案评审')
    await approve('评审方案', '同名账号已核对')
    const edit = button('改派 T-1')
    await edit.focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toContainText(text('dev_a'))
    await expect(owner.locator('option[value=dev_a]')).toHaveCount(0)
    await owner.selectOption({ label: text('dev_b') })
    await fill('reason', '同行接手')
    await fit()
    await submit('确认改派')
    await page.reload()
    await expect(page.locator('.task-detail')).toContainText(text('dev_b'))
    const item = read()
    expect(item.tasks[0]?.owner).toBe('dev_b')
    expect(item.designs.at(-1)?.submittedPlan?.[0]?.owner).toBe('dev_a')
    expect(store.history('OWNERNAMES', { requirement: id })[0]?.note).toContain('dev_a → dev_b')
  } finally {
    await app.close()
    store.close()
  }
  console.log('Verified stored owner IDs, frozen plan and reassignment')
} finally {
  await browser.close()
}
